import {randomUUID,createHash} from 'node:crypto';
import {valid} from './external.mjs';
import {planner} from './graph-plan.mjs';

// Single process, single execution slot. A ticket holds its declared resource
// from first launch until approval or terminal failure, including rework delays.
export function delivery({handle,launch,flow,read,recover,db,lookup,fail,active,engines,roots,meter,transaction,notify}){
 const state="json_extract(record,'$.state')",project="json_extract(record,'$.project')";
 const liveWhere=`${state} IN ('queued','waiting','running','review')`;
 const live=t=>t&&['queued','waiting','running','review'].includes(t.state);
 db.exec(`CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY, record TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS dag33_plans(id TEXT PRIMARY KEY,project TEXT NOT NULL,source TEXT NOT NULL,engine TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(project,source)) STRICT;
  CREATE TABLE IF NOT EXISTS dag33_edges(up TEXT,down TEXT,PRIMARY KEY(up,down)) STRICT;
  CREATE INDEX IF NOT EXISTS dag33_back ON dag33_edges(down,up);
  CREATE INDEX IF NOT EXISTS dag33_history ON dag33_plans(project,created DESC);
  CREATE INDEX IF NOT EXISTS ticket33_project ON tickets(${project});
  CREATE INDEX IF NOT EXISTS ticket33_live ON tickets(${project}) WHERE ${liveWhere};
  CREATE INDEX IF NOT EXISTS ticket33_graph ON tickets(json_extract(record,'$.graph'),json_extract(record,'$.ordinal'));
  CREATE INDEX IF NOT EXISTS ticket33_queue ON tickets(json_extract(record,'$.due')) WHERE ${state}='queued';
  CREATE UNIQUE INDEX IF NOT EXISTS ticket33_lock ON tickets(json_extract(record,'$.resource')) WHERE json_extract(record,'$.holding')=1;
  CREATE INDEX IF NOT EXISTS job33_project ON jobs(json_extract(record,'$.project'));
  CREATE INDEX IF NOT EXISTS job33_source ON jobs(json_extract(record,'$.project'),json_extract(record,'$.source'));
  CREATE INDEX IF NOT EXISTS job33_active ON jobs(json_extract(record,'$.state'));
  CREATE INDEX IF NOT EXISTS round33_submitted ON rounds(project,id DESC) WHERE submitted IS NOT NULL;`);
 const put=db.prepare('INSERT INTO tickets(id,record) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record');
 const byId=db.prepare('SELECT record FROM tickets WHERE id=?');
 const parse=r=>r?JSON.parse(r.record):null;
 const ticket=id=>typeof id==='string'?parse(byId.get(id)):null;
 const forGraph=db.prepare("SELECT record FROM tickets WHERE json_extract(record,'$.graph')=? ORDER BY json_extract(record,'$.ordinal')");
 const liveQuery=db.prepare(`SELECT id FROM tickets INDEXED BY ticket33_live WHERE ${liveWhere} AND ${project}=? LIMIT 1`);
 const liveProject=p=>typeof p==='string'&&!!liveQuery.get(p);
 const lockQuery=db.prepare(`SELECT id,${project} project,json_extract(record,'$.item') item,json_extract(record,'$.resource') resource FROM tickets INDEXED BY ticket33_lock WHERE json_extract(record,'$.holding')=1`);
 const locks=()=>lockQuery.all();
 const upstream=db.prepare('SELECT t.id,json_extract(t.record,\'$.item\') item,json_extract(t.record,\'$.state\') state FROM dag33_edges e JOIN tickets t ON e.up=t.id WHERE e.down=?');
 const downstream=db.prepare('SELECT down FROM dag33_edges WHERE up=?');
 // Only the ordered partial index of queued tickets is walked; terminated rows
 // cannot enter this query. A locked resource must not block unrelated work.
 const readySQL=`SELECT q.record FROM tickets AS q INDEXED BY ticket33_queue
   WHERE json_extract(q.record,'$.state')='queued' AND NOT EXISTS (
    SELECT 1 FROM tickets AS h INDEXED BY ticket33_lock WHERE json_extract(h.record,'$.holding')=1
    AND json_extract(h.record,'$.resource')=json_extract(q.record,'$.resource') AND h.id<>q.id)
   ORDER BY json_extract(q.record,'$.due'),q.rowid LIMIT 1`;
 const first=db.prepare(readySQL);
 const stats={wakeups:0,readyReads:0,launches:0};
 let timer,wakePending=false;
 function update(t,s,note=''){
  t.state=s;t.note=note;t.updated=new Date().toISOString();
  if(!live(t))t.holding=false;
  put.run(t.id,JSON.stringify(t));
 }
 const digest=data=>createHash('sha256').update(data).digest('hex');
 function gate(row){
  if(!row.revision.startsWith('job-'))return;
  const job=db.prepare('SELECT record FROM jobs WHERE id=?').get(row.revision.slice(4));if(!job)return;
  const j=JSON.parse(job.record);if(!j.ticket||j.project!==row.project||!j.review)return;
  const entries=JSON.parse(row.draft).entries;
  for(const [id,a] of Object.entries(entries))if(a.v==='keep'){
   let rev=row.revision,ok=false;
   while(rev){
    const evidence=db.prepare('SELECT data,digest FROM evidence WHERE project=? AND revision=? AND item=?').all(row.project,rev,id);
    if(evidence.some(x=>x.data.length&&digest(x.data)===x.digest)){ok=true;break}
    const prev=JSON.parse(lookup(row.project,rev).migration||'null');if(!prev?.unchanged?.includes(id))break;
    rev=prev.from;if(JSON.parse(lookup(row.project,rev).snapshot).entries[id]?.v!=='keep')break;
   }
   if(!ok)fail(409,`${id} 缺少可校验的证据附件，不能标记通过`);
  }
 }
 // Propagate only along outgoing edges. A parent that is merely finished,
 // in review or retrying never releases any of its dependents.
 function settle(t,s,note=''){
  transaction(()=>{
   update(t,s,note);if(!t.graph)return;
   const changes=[t.id];
   for(const id of changes)for(const {down} of downstream.all(id)){
    const child=ticket(down);if(child?.state!=='waiting')continue;
    const parents=upstream.all(down),bad=parents.find(x=>['halted','manual','blocked','cancelled'].includes(x.state));
    if(bad){update(child,'blocked',`前置 ${bad.item} 未通过，未派发`);changes.push(down)}
    else if(parents.length===child.needs.length&&parents.every(x=>x.state==='done'))update(child,'queued','前置任务已全部验收');
   }
  });
 }
 function wake(){
  clearTimeout(timer);timer=undefined;
  if(wakePending)return;
  wakePending=true;queueMicrotask(()=>{wakePending=false;try{pump()}catch(e){console.error('调度暂停：请检查本地数据库',e.code)}finally{notify()}});
 }
 function halt(t,e){settle(t,'halted',e.status?e.message:'范围变更或状态异常，请人工检查')}
 function pump(){
  stats.wakeups++;
  while(!active()){
   const t=parse(first.get());if(!t)return;
   stats.readyReads++;
   const remaining=t.due-Date.now();
   if(remaining>0){timer=setTimeout(wake,Math.min(remaining,2147483647));timer.unref();return}
   try{
    // launch repeats the scope, executor, whitelist and token-budget checks.
    const {id}=launch(t,null,t.id);stats.launches++;t.jobs.push(id);
    t.holding=!!t.resource;update(t,'running');
    if(!active())closed(read(id));
    return;
   }catch(e){halt(t,e)}
  }
 }
 function closed(j){
  const t=ticket(j.ticket);
  try{
   if(!t||t.state!=='running'||t.jobs.at(-1)!==j.id)return;
   if(j.state!=='finished')return settle(t,'halted','执行未完成：'+j.state);
   const {url}=handle({action:'accept',id:j.id,confirmed:true,summary:'未核验。请核对输出，在本轮逐项附上独立证据。'});
   t.review=url;update(t,'review','等待证据与人工验收');
  }catch(e){halt(t,e)}finally{wake()}
 }
 function submitted(p,revision){
  const r=revision.startsWith('job-')&&db.prepare('SELECT record FROM jobs WHERE id=?').get(revision.slice(4));
  const j=parse(r);
  if(!j||!j.review||j.project!==p){
   // Invalidate queued authorizations for a superseded baseline. A running
   // process cannot be retroactively un-sent; its results remain reviewable.
   if(liveProject(p)){
    const newer=lookup(p,revision);
    const rows=db.prepare(`SELECT id FROM tickets INDEXED BY ticket33_live WHERE ${liveWhere} AND ${project}=?`).all(p);
    for(const row of rows){const t=ticket(row.id);if(['queued','waiting'].includes(t.state)&&lookup(p,t.baseline||t.source).id<newer.id)settle(t,'halted','方案已更新，请重新授权')}
    wake();
   }else notify();
   return;
  }
  const t=ticket(j.ticket);if(!t||t.state!=='review'||t.jobs.at(-1)!==j.id)return;
  try{
   const row=lookup(p,revision);if(!row.snapshot)return;
   const votes=JSON.parse(row.snapshot).entries,items=JSON.parse(row.document).batches.flatMap(x=>x.items);
   if(items.every(i=>votes[i.id]?.v==='keep'))return settle(t,'done','人工验收通过');
   if(!items.some(i=>['change','no'].includes(votes[i.id]?.v))||t.jobs.length>t.limit)return settle(t,'manual','有待定项或返工次数已用完');
   const scope=flow.scope(p,revision,null,t.graph);if(!scope.lines.length)throw Error();
   Object.assign(t,{source:revision,criteria:scope.criteria,prompt:scope.prompt,due:Date.now()+3000,review:null});update(t,'queued','仅返工未通过项');
  }catch(e){halt(t,e)}finally{wake()}
 }
 function settings(b){
  const {project,limit,delay,engine,root,timeout}=b;
  if(!valid(project)||!Number.isInteger(limit)||limit<0||limit>2||!Number.isInteger(delay)||delay<0||delay>86400||!Number.isInteger(timeout)||timeout<1||timeout>1800||!engines.includes(engine)||(engine==='demo'?root!=='demo':!roots.includes(root)))fail(400,'调度参数无效');
  if(active()?.project===project)fail(409,'本项目已有任务执行中');
  meter.checkCLI(project,engine);
 }
 function authorize(b){if(b.confirmed!==true||b.allowReview!==true||(b.limit&&b.allowRework!==true))fail(403,'请单独授权排程、转验收和返工')}
 const plan=planner({db,flow,fail,settings,liveProject,locks});
 function scheduleGraph(b){
  authorize(b);
  const id=transaction(()=>{
   const {ordered,fingerprint}=plan.preview(b);
   if(b.fingerprint!==fingerprint)fail(409,'预览已失效或参数变化，请重新核对');
   const {project,source,engine,root,timeout,limit,prompt}=b;
   const id=randomUUID(),due=Date.now()+b.delay*1000,keys=new Map(ordered.map(n=>[n.id,randomUUID()]));
   db.prepare('INSERT INTO dag33_plans VALUES(?,?,?,?,?)').run(id,project,source,engine,new Date().toISOString());
   const edge=db.prepare('INSERT INTO dag33_edges VALUES(?,?)');
   ordered.forEach(({id:item,text,needs,resource},ordinal)=>{
    const tid=keys.get(item);
    for(const up of needs)edge.run(keys.get(up),tid);
    update({id:tid,graph:id,ordinal,project,source,baseline:source,item,text,needs,resource,engine,root,timeout,limit,prompt,criteria:text,jobs:[],due},needs.length?'waiting':'queued');
   });
   return id;
  });
  wake();return {id};
 }
 const clean=({prompt,criteria,root,text,...t})=>t;
 function board(p){
  if(!valid(p))fail(400,'项目 ID 无效');
  let available=null,reason='';try{available=plan.available(p)}catch(e){if(!e.status)throw e;reason=e.message}
  const projects=db.prepare('SELECT project FROM rounds UNION SELECT project FROM spaces UNION SELECT project FROM materials UNION SELECT project FROM dag33_plans ORDER BY 1').all().map(x=>x.project);
  const held=locks();
  const graphs=db.prepare(`SELECT * FROM dag33_plans WHERE project=? ORDER BY created DESC LIMIT 20`).all(p).map(g=>{
   const nodes=forGraph.all(g.id).map(r=>{
    const t=parse(r);let note=t.note;
    const owner=held.find(h=>h.resource===t.resource&&h.id!==t.id);
    if(t.state==='queued'&&owner)note=`等待资源 ${t.resource} · ${owner.project} / ${owner.item}`;
    if(t.state==='waiting')note='等待验收：'+upstream.all(t.id).filter(x=>x.state!=='done').map(x=>x.item).join('、');
    return {id:t.item,text:t.text,needs:t.needs,resource:t.resource,state:t.state,note,ticket:t.id,jobs:t.jobs,review:t.review||null,due:t.due,limit:t.limit};
   });return {...g,nodes};
  });
  return {projects,plan:available,reason,engines,roots,graphs,locks:held.map(({id,...h})=>h),stats:{...stats,armed:!!timer}};
 }
 function route(b){
  if(b.action==='graphBoard')return board(b.project);
  if(b.action==='graphPreview'){const {ordered,...result}=plan.preview(b);return result}
  if(b.action==='graphSchedule')return scheduleGraph(b);
  if(b.action==='graphCancel'){
   if(b.confirmed!==true||!valid(b.id))fail(403,'请确认撤销整张图');
   const rows=forGraph.all(b.id).map(parse).filter(live);if(!rows.length)fail(409,'没有活动节点');
   transaction(()=>{for(const t of rows)update(t,'cancelled','已撤销整图授权')});
   if(rows.some(t=>t.jobs.includes(active()?.id)))active().stop('stopped');wake();return {ok:true};
  }
  if(b.action==='tickets'){
   if(b.project!=null&&!valid(b.project))fail(400,'项目 ID 无效');
   const args=b.project?[b.project]:[];
   const query=`SELECT record FROM tickets ${b.project?'WHERE '+project+'=?':''} ORDER BY rowid DESC`;
   if(b.recent===true){
    const running=db.prepare(`SELECT record FROM tickets INDEXED BY ticket33_live WHERE ${liveWhere}${b.project?' AND '+project+'=?':''}`).all(...args);
    const seen=new Map([...running,...db.prepare(query+' LIMIT 50').all(...args)].map(r=>{const t=parse(r);return [t.id,clean(t)]}));
    return {tickets:[...seen.values()]};
   }
   return {tickets:db.prepare(query).all(...args).map(r=>clean(parse(r)))};
  }
  if(b.action==='cancel'){
   const t=ticket(b.id);if(!live(t))fail(409,'授权已终止');
   settle(t,'cancelled','人工撤销');if(t.jobs.includes(active()?.id))active().stop('stopped');wake();return {ok:true};
  }
  if(b.action==='schedule'){
   const {project,source,limit,delay,engine,root,timeout,prompt,criteria}=b;
   authorize(b);settings(b);
   const scope=flow.scope(project,source);if(!scope.lines.length||scope.prompt!==prompt||scope.criteria!==criteria)fail(409,'请重新核对派工单');
   if(liveProject(project))fail(409,'本项目已有交付计划');
   const id=randomUUID();update({id,project,source,baseline:scope.baseline,engine,root,timeout,limit,prompt,criteria,jobs:[],due:Date.now()+delay*1000},'queued');wake();return {id};
  }
  if(b.action==='start'&&liveProject(b.project))fail(409,'请先撤销项目交付计划');
  if(['accept','retry'].includes(b.action)){const j=read(b.id);if(j.graph||liveProject(j.project))fail(409,'编排任务不可绕过依赖单独操作，请查看计划')}
  return handle(b);
 }
 route.verify=gate;route.closed=closed;
 route.submitted=(p,r)=>queueMicrotask(()=>{try{submitted(p,r)}catch(e){console.error('验收事件处理异常',e.code)}});
 route.recover=()=>{
  recover();
  const records=db.prepare(`SELECT record FROM tickets INDEXED BY ticket33_live WHERE ${liveWhere}`).all();
  transaction(()=>{for(const r of records)update(parse(r),'halted','服务重启，旧授权失效')});
 };
 route.diagnostics=()=>({...stats,armed:!!timer,plan:db.prepare('EXPLAIN QUERY PLAN '+readySQL).all().map(x=>x.detail)});
 return route;
}
