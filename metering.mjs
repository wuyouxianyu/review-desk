// One row per *attempt*, independent of successful chat history. Never log payloads,
// responses, provider URLs, credentials, filenames or upstream errors here.
import {randomUUID} from 'node:crypto';
import {problem,validModel} from './provider.mjs';
import {valid} from './external.mjs';
import {efficiency} from './efficiency.mjs';

const isCount = n => Number.isSafeInteger(n) && n>=0 && n<=1e12;
const isRate = x => Number.isFinite(x) && x>=0 && x<=1e6;
const projectId = p => {
  if(typeof p!=='string'||!valid(p))problem('请指定有效项目 ID');
  return p;
};
export function normalizeUsage(u){
  let input=isCount(u?.input)?u.input:null,output=isCount(u?.output)?u.output:null;
  let total=isCount(u?.total)?u.total:null;
  if(input!==null && output!==null)total=Math.max(total??0,input+output);
  // One useful subtotal is not enough to infer the missing side of the invoice.
  if(total!==null && total<Math.max(input??0,output??0))total=null;
  return {input,output,total};
}
function charge(row){
  if([row.input,row.output,row.inRate,row.outRate].some(x=>x==null))return null;
  return (row.input*row.inRate+row.output*row.outRate)/1e6;
}
export function metering({db,transaction}){
  db.exec(`CREATE TABLE IF NOT EXISTS limits31(project TEXT PRIMARY KEY,cap INTEGER,maxOutput INTEGER,version INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS rates31(supplier TEXT,model TEXT,inRate REAL,outRate REAL,version INTEGER NOT NULL,PRIMARY KEY(supplier,model)) STRICT;
    CREATE TABLE IF NOT EXISTS usage31(
      id TEXT PRIMARY KEY,project TEXT NOT NULL,mode TEXT NOT NULL,supplier TEXT NOT NULL,provider TEXT NOT NULL,
      model TEXT NOT NULL,protocol TEXT NOT NULL,start INTEGER NOT NULL,ms INTEGER,state TEXT NOT NULL,
      input INTEGER,output INTEGER,total INTEGER,inRate REAL,outRate REAL,reserved INTEGER NOT NULL,
      reconciled INTEGER, estimate INTEGER, outputCap INTEGER) STRICT;
    CREATE INDEX IF NOT EXISTS usage31_project_time ON usage31(project,start DESC);`);
  const limit=p=>db.prepare('SELECT cap,maxOutput,version FROM limits31 WHERE project=?').get(p)??{cap:null,maxOutput:null,version:0};
  const rate=(supplier,model)=>db.prepare('SELECT inRate,outRate,version FROM rates31 WHERE supplier=? AND model=?').get(supplier,model)??{inRate:null,outRate:null,version:0};
  function budget(p){
    const {used,held,unknown}=db.prepare(`SELECT COALESCE(SUM(total),0) used, COALESCE(SUM(reserved),0) held,
      count(*) FILTER(WHERE total IS NULL AND state!='running') unknown FROM usage31 WHERE project=?`).get(p);
    const policy=limit(p);
    return {...policy,used,held,unknown,remaining:policy.cap==null?null:Math.max(0,policy.cap-used-held)};
  }
  function setLimit(b){
    const p=projectId(b.project),{cap,maxOutput,version}=b;
    if(cap!==null&&!isCount(cap)||maxOutput!==null&&(!isCount(maxOutput)||maxOutput<1||maxOutput>1000000))problem('预算应为非负整数；单次输出上限为 1–1,000,000');
    if(version!==limit(p).version)problem('预算已在其他窗口修改，请刷新',409);
    db.prepare('INSERT OR REPLACE INTO limits31 VALUES(?,?,?,?)').run(p,cap,maxOutput,version+1);
    return budget(p);
  }
  function setRate(b){
    const cfg=typeof b.profile==='string'&&db.prepare('SELECT config FROM profiles WHERE id=?').get(b.profile);
    if(!cfg)problem('模型配置不存在，请刷新');
    const {supplier,model,stamp}=JSON.parse(cfg.config),{inRate,outRate,version}=b;
    if(b.stamp!==stamp||rate(supplier,model).version!==version)problem('模型或单价已变化，请刷新',409);
    if(!(inRate===null&&outRate===null)&&!(isRate(inRate)&&isRate(outRate)))problem('输入、输出单价须同时设置或同时留空，范围 0–1,000,000');
    db.prepare('INSERT OR REPLACE INTO rates31 VALUES(?,?,?,?,?)').run(supplier,model,inRate,outRate,version+1);
    return {ok:true};
  }
  function checkCLI(project,engine){
    if(engine==='demo')return;
    const l=limit(project);
    if(l.cap!==null||l.maxOutput!==null)problem('此项目已设置 Token 限制，外部 CLI 无法执行该限制，本次未派发。可使用本机模拟。',409);
  }
  function begin({project,mode,supplier,provider,model,protocol,messages,job}){
    projectId(project);
    if(!validModel(model))problem('模型编号无效');
    return transaction(()=>{
      const b=budget(project),id=job??randomUUID(),start=Date.now();
      const est=job?null:Buffer.byteLength(JSON.stringify(messages),'utf8')+16+messages.length*8;
      let outputCap=b.maxOutput,hold=0;
      if(job)checkCLI(project,model);
      if(b.cap!==null){
        if(b.unknown)problem('有未核对的 Token 用量，请先在成本与效率中补录',409);
        const left=b.remaining-est;
        if(left<1)problem(`Token 预算不足：可用 ${b.remaining}，本次输入保守预估 ${est}，未发出请求`,409);
        outputCap=Math.min(left,outputCap??4096);
      }
      if(!job)hold=est+(outputCap??4096);
      const {inRate,outRate}=rate(supplier,model);
      db.prepare(`INSERT INTO usage31(id,project,mode,supplier,provider,model,protocol,start,state,inRate,outRate,reserved,estimate,outputCap)
        VALUES(?,?,?,?,?,?,?,?,'running',?,?,?,?,?)`).run(id,project,mode,supplier,provider,model,protocol,start,inRate,outRate,hold,est,outputCap);
      let reported=null;
      return {
        outputCap,onUsage:u=>{reported=u},
        end(state,u=reported){
          const {input,output,total}=normalizeUsage(u),ms=Math.max(0,Date.now()-start);
          const changed=db.prepare(`UPDATE usage31 SET state=?,input=?,output=?,total=?,ms=?,reserved=0 WHERE id=? AND state='running'`)
            .run(state,input,output,total,ms,id).changes;
          if(!changed)throw Error('usage entry already closed');
          return {usage:u?{input,output,total}:null,ms,cny:charge({input,output,inRate,outRate}),budget:budget(project)};
        }
      };
    });
  }
  // No automatic guesses on lost connections. Only allow resolving missing fields;
  // previously reported counts and historical rate snapshots cannot be edited.
  function reconcile(b){
    if(typeof b.id!=='string'||b.confirmed!==true||!isCount(b.input)||!isCount(b.output))problem('请根据账单确认输入和输出 Token');
    const r=db.prepare('SELECT * FROM usage31 WHERE id=? AND project=?').get(b.id,projectId(b.project));
    if(!r||r.state==='running'||r.reconciled||r.total!==null&&r.input!==null&&r.output!==null)problem('此记录不可补录，请刷新',409);
    if(r.input!==null&&r.input!==b.input||r.output!==null&&r.output!==b.output||r.total!==null&&r.total!==b.input+b.output)problem('与已返回的用量不符');
    const manual=b.inRate!=null||b.outRate!=null;
    if(manual&&(r.inRate!==null||!isRate(b.inRate)||!isRate(b.outRate)))problem('补录单价无效');
    db.prepare(`UPDATE usage31 SET input=?,output=?,total=?,reconciled=?,inRate=?,outRate=? WHERE id=?`)
      .run(b.input,b.output,b.input+b.output,Date.now(),manual?b.inRate:r.inRate,manual?b.outRate:r.outRate,b.id);
    return {ok:true};
  }
  function report(project){
    const p=project==null?null:projectId(project);
    const projects=db.prepare(`SELECT project FROM spaces UNION SELECT project FROM turns UNION SELECT project FROM materials UNION SELECT project FROM rounds
      UNION SELECT project FROM limits31 UNION SELECT project FROM usage31 UNION SELECT json_extract(record,'$.project') FROM jobs ORDER BY 1`).all().map(r=>r.project);
    const profiles=db.prepare(`SELECT p.id,p.config,json_extract(s.config,'$.name') provider FROM profiles p
      JOIN suppliers s ON s.id=json_extract(p.config,'$.supplier') ORDER BY p.rowid`).all().map(r=>{
        const {supplier,model,name,stamp}=JSON.parse(r.config);
        return {id:r.id,stamp,provider:r.provider,model,name,...rate(supplier,model)};
      });
    const cols='id,project,mode,provider,model,protocol,start,ms,state,input,output,total,inRate,outRate,reconciled,estimate,outputCap';
    const records=db.prepare(`SELECT ${cols} FROM usage31 ${p?'WHERE project=?':''} ORDER BY start DESC,rowid DESC`).all(...(p?[p]:[]));
    const totals={used:0,cny:0,unknown:0,unpriced:0,running:0,failed:0,ms:0,priced:0};
    for(const r of records){
      r.cny=charge(r);
      if(r.state==='running'){totals.running++;r.ms=Math.max(0,Date.now()-r.start);continue}
      if(r.state!=='ok')totals.failed++;
      totals.ms+=r.ms??0;
      if(r.total==null)totals.unknown++;else totals.used+=r.total;
      if(r.cny==null)totals.unpriced++;else{totals.cny+=r.cny;totals.priced++}
    }
    return {project:p,projects,profiles,totals,records,budget:p?budget(p):null,efficiency:efficiency(db,p)};
  }
  function route(b){
    if(b.action==='report')return report(b.project);
    if(b.action==='balance')return budget(projectId(b.project));
    if(b.action==='limit')return transaction(()=>setLimit(b));
    if(b.action==='rate')return transaction(()=>setRate(b));
    if(b.action==='reconcile')return transaction(()=>reconcile(b));
    problem('未知的用量操作');
  }
  return {begin,budget,checkCLI,route,recover:()=>db.exec("UPDATE usage31 SET state='interrupted',reserved=0 WHERE state='running'")};
}
