import {randomUUID,createHash} from 'node:crypto';
export function delivery({handle,launch,flow,read,recover,db,lookup,fail,active,engines,roots}){
 db.exec('CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY, record TEXT NOT NULL)');
 const save=t=>db.prepare('INSERT OR REPLACE INTO tickets VALUES(?,?)').run(t.id,JSON.stringify(t));
 const all=()=>db.prepare('SELECT record FROM tickets ORDER BY rowid').all().map(r=>JSON.parse(r.record));
 const live=t=>['queued','running','review'].includes(t.state);
 const update=(t,state,note='')=>{t.state=state;t.note=note;t.updated=new Date().toISOString();save(t)};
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
 function tick(){
  for(const t of all().filter(live).sort((a,b)=>a.due-b.due))try{
   if(t.state==='queued'){
    if(active()||t.due>Date.now())continue;
    const scope=flow.scope(t.project,t.source);if(scope.prompt!==t.prompt||scope.criteria!==t.criteria)throw Error();
    const {id}=launch(t,null,t.id);t.jobs.push(id);update(t,'running');continue;
   }
   const j=read(t.jobs.at(-1));
   if(t.state==='running'){
    if(['running','stopping'].includes(j.state))continue;
    if(j.state!=='finished'){update(t,'halted',j.state);continue}
    const {url}=handle({action:'accept',id:j.id,confirmed:true,summary:'未核验。请在任务中心核对输出，在本轮逐项附上独立证据。'});
    t.review=url;update(t,'review');continue;
   }
   const source='job-'+j.id,row=lookup(t.project,source);if(!row.snapshot)continue;
   const votes=JSON.parse(row.snapshot).entries,items=JSON.parse(row.document).batches.flatMap(x=>x.items);
   if(items.every(i=>votes[i.id]?.v==='keep')){update(t,'done');continue}
   if(!items.some(i=>['change','no'].includes(votes[i.id]?.v))||t.jobs.length>t.limit){update(t,'manual','有待定项或返工次数已用完');continue}
   const scope=flow.scope(t.project,source);if(!scope.lines.length)throw Error();
   Object.assign(t,{source,criteria:scope.criteria,prompt:scope.prompt,due:Date.now()+3000,review:null});update(t,'queued','仅返工未通过项');
  }catch(e){update(t,'halted',e.status?e.message:'范围变更或状态异常，请人工检查')}
 }
 function route(b){
  if(b.action==='tickets')return {tickets:all().reverse().map(({prompt,criteria,root,...t})=>t)};
  if(b.action==='cancel'){
   const t=all().find(t=>t.id===b.id);if(!t||!live(t))fail(409,'授权已终止');
   update(t,'cancelled');if(t.jobs.includes(active()?.id))active().stop('stopped');return {ok:true};
  }
  if(b.action==='schedule'){
   const {project,source,limit,delay,engine,root,timeout,prompt,criteria}=b;
   if(b.confirmed!==true||b.allowReview!==true||(limit&&b.allowRework!==true))fail(403,'请单独授权排程、转验收和返工');
   if(!Number.isInteger(limit)||limit<0||limit>2||!Number.isInteger(delay)||delay<0||delay>86400||!Number.isInteger(timeout)||timeout<1||timeout>1800||!engines.includes(engine)||(engine==='demo'?root!=='demo':!roots.includes(root)))fail(400,'调度参数无效');
   const scope=flow.scope(project,source);if(!scope.lines.length||scope.prompt!==prompt||scope.criteria!==criteria)fail(409,'请重新核对派工单');
   if(all().some(t=>live(t)&&t.project===project))fail(409,'本项目已有交付计划');
   const id=randomUUID();update({id,project,source,engine,root,timeout,limit,prompt,criteria,jobs:[],due:Date.now()+delay*1000},'queued');return {id};
  }
  if(b.action==='start'&&all().some(t=>live(t)&&t.project===b.project))fail(409,'请先撤销项目交付计划');
  if(['accept','retry'].includes(b.action)){const j=read(b.id);if(all().some(t=>live(t)&&t.project===j.project))fail(409,'自动交付处理中，若需手动操作请先撤销授权')}
  return handle(b);
 }
 route.verify=gate;
 route.recover=()=>{recover();for(const t of all().filter(live))update(t,'halted','服务重启，旧授权失效');setInterval(tick,500).unref()};
 return route;
}
