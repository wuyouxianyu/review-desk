import {delivery} from './delivery.mjs';
import {workflow,issues} from './workflow.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {realpathSync,statSync} from 'node:fs';
import {isAbsolute,delimiter,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {valid} from './external.mjs';
const here=fileURLToPath(new URL('.',import.meta.url));
function approved(path,folder=false){
 try{if(!path||!isAbsolute(path))return;const p=realpathSync(path);if(folder?statSync(p).isDirectory():statSync(p).isFile()&&(process.platform!=='win32'||/\.exe$/i.test(p)))return p}catch{}
}
export function dispatch({db,fail,transaction,create,testDir,lookup,list,meter,notify}){
 const isolated=testDir&&!globalThis[Symbol.for('desk.fixture')];
 const roots=isolated?[]:[...new Set((process.env.DESK33_ROOTS||'').split(delimiter).map(x=>approved(x,true)).filter(Boolean))];
 const adapters={demo:[process.execPath,[join(here,'demo-worker.mjs')]],codex:[approved(process.env.DESK33_CODEX),['exec','--sandbox','read-only','--skip-git-repo-check','--ephemeral','-']],claude:[approved(process.env.DESK33_CLAUDE),['-p','--tools','','--permission-mode','dontAsk','--no-session-persistence','--output-format','text']]};
 const engines=Object.keys(adapters).filter(k=>k==='demo'||(!isolated&&roots.length&&adapters[k][0]));
 db.exec('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, record TEXT NOT NULL)');
 const flow=workflow({db,fail,lookup,list});
 const save=j=>{j.issues=issues(j);return db.prepare('INSERT OR REPLACE INTO jobs VALUES(?,?)').run(j.id,JSON.stringify(j))};
 const read=id=>{const r=typeof id==='string'&&db.prepare('SELECT record FROM jobs WHERE id=?').get(id);if(!r)fail(404,'任务不存在');return JSON.parse(r.record)};
 const now=()=>new Date().toISOString();
 let active;
 function recover(){for(const r of db.prepare("SELECT record FROM jobs WHERE json_extract(record,'$.state') IN ('running','stopping')").all())save({...JSON.parse(r.record),state:'interrupted',end:now()})}
 const mask=s=>s.replace(/(?:sk-|ghp_|Bearer\s+)[\w./+-]+|(?:api[_-]?key|password|token)\s*[:=]\s*\S+/gi,'[已隐藏]');
 function launch(spec,parent,ticket){
  let plan;
  if(spec.source){
    plan=flow.scope(spec.project,spec.source,parent,ticket?spec.graph??null:null,ticket?spec.item??null:null);
    if(!plan.lines.length)fail(409,'没有可派发条目');
    if(spec.prompt!==plan.prompt||spec.criteria!==plan.criteria)fail(409,'要求必须与已提交决定一致，请重新预览');
  }else if(valid(spec.project)&&flow.hasPlan(spec.project))fail(409,'此项目有审核方案，请从项目中心按已提交范围派发');
  if(active)fail(409,'已有执行中的任务，请等待或先停止');
  const {engine,root,project,prompt,criteria,timeout}=spec;
  if(!valid(project)||!engines.includes(engine)||typeof prompt!=='string'||!prompt.trim()||prompt.length>8000||typeof criteria!=='string'||!criteria.trim()||criteria.length>(plan?60000:3000)||criteria.trim().split(/\n/).length>(plan?300:20)||!Number.isInteger(timeout)||timeout<1||timeout>1800)fail(400,'请核对执行器、项目 ID、要求、验收点和超时');
  if(mask(prompt+criteria)!==prompt+criteria)fail(400,'请先删除疑似敏感信息');
  const demo=engine==='demo';if(demo?root!=='demo':!roots.includes(root)||approved(root,true)!==root)fail(400,'目录不在已授权清单');
  const [exe,args]=adapters[engine];if(!demo&&approved(exe)!==exe)fail(409,'执行器路径已变化');
  const j={ticket,graph:ticket?spec.graph:undefined,item:ticket?spec.item:undefined,source:plan?.source,baseline:plan?.baseline,fixed:plan?.fixed,previous:plan?.previous,scopeIds:plan?.lines.map(x=>x.id),kind:plan?.kind,id:randomUUID(),engine,root,project,prompt,criteria,timeout,parent,state:'running',start:now(),log:'',output:''};
  const attempt=demo?null:meter.begin({project,mode:'cli',supplier:'external',provider:'外部执行器',model:engine,protocol:'cli',job:j.id});
  save(j);
  const env={};for(const k of ['PATH','SystemRoot','WINDIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','LANG'])if(process.env[k])env[k]=process.env[k];
  let child;try{child=spawn(exe,args,{shell:false,cwd:demo?here:root,windowsHide:true,env,stdio:'pipe'})}catch{j.state='failed';j.end=now();j.log='无法启动进程';save(j);attempt?.end('failed',{input:0,output:0,total:0});return {id:j.id}}
  let reason='',out='',err='',timer,finished=false;
  function stop(why){
   if(reason||finished)return;reason=why;j.state='stopping';save(j);
   if(!child.pid||child.exitCode!==null)return;
   if(process.platform==='win32'){
    const killer=spawn(join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
    killer.on('error',()=>child.kill());killer.on('exit',code=>{if(code)child.kill()});
   }else child.kill('SIGKILL');
  }
  active={id:j.id,project,stop};timer=setTimeout(()=>stop('timeout'),timeout*1000);
  const snapshot=()=>{j.output=mask(out);j.log=mask(err);save(j)};
  for(const [s,isOut] of [[child.stdout,true],[child.stderr,false]])s.setEncoding('utf8').on('data',t=>{
   if(finished||reason)return;
   if(isOut)out+=t;else err+=t;
   if(out.length+err.length>96000){out=out.slice(0,96000);err=err.slice(0,12000);stop('limit')}
   snapshot();
  });
  child.stdin.on('error',()=>{});child.on('error',()=>{err+='\n进程启动失败，请检查本地配置。'});
  child.on('close',code=>{finished=true;clearTimeout(timer);j.end=now();j.code=code;j.state=reason||(code===0&&out.trim()?'finished':'failed');snapshot();active=null;try{attempt?.end(j.state==='finished'?'ok':j.state)}finally{route.closed(j)}});
  child.stdin.end(`仅做只读分析，不修改文件，不执行外部操作。区分实测和推测，按验收点给出依据及未知项。\n任务：${prompt}\n验收点：${criteria}\n`);
  return {id:j.id};
 }
 function handle(b){
  const {action,id}=b;
  if(['board','archive','materials'].includes(action))return transaction(()=>flow.board(b));
  if(action==='scope')return flow.scope(b.project,b.source);
  if(action==='list')return {roots,engines,jobs:db.prepare("SELECT id,json_extract(record,'$.project') project,json_extract(record,'$.state') state,json_extract(record,'$.start') start FROM jobs ORDER BY start DESC").all()};
  if(action==='get')return read(id);
  if(action==='stop'){if(active?.id!==id||!active)fail(409,'任务已结束');active.stop('stopped');return {id}}
  if(b.confirmed!==true)fail(403,'需要单独确认');
  if(action==='start')return launch(b,null);
  const j=read(id);
  if(action==='retry'){if(!issues(j).length)fail(409,'只能重试未正常完成的任务');return launch(j,j.id)}
  if(action!=='accept'||j.state!=='finished'||j.review)fail(409,'只能将正常退出且未转审的任务转为待验收');
  return transaction(()=>{
   let items=j.criteria.split('\n').map(x=>x.trim()).filter(Boolean).map((title,i)=>({id:'C'+(i+1),title,proposal:'根据实际证据确认：'+title,impact:'保留表示认可此项。证据不够请选择再议或修改，并写明缺口。'}));
   const rework=j.kind==='rework';
   if(rework){
    const prior=lookup(j.project,j.source),votes=JSON.parse(prior.snapshot).entries;
    items=JSON.parse(prior.document).batches.flatMap(b=>b.items).map(item=>votes[item.id]?.v==='keep'?item:{...item,impact:'本轮 '+j.id.slice(0,8)+(j.scopeIds.includes(item.id)?' 已列入复查，需重新验收。':' 未列入复查，继续待定。')});
   }
   const document={format:'batch-review/document@1',project:j.project,revision:'job-'+j.id,name:j.project,title:(j.engine==='demo'?'【模拟】':'')+'任务验收 · '+j.prompt.slice(0,48),lead:'进程正常退出不等于验收通过。逐项核对，未验证的内容不能视为事实。',sections:[{title:'任务要求',paragraphs:[j.prompt]},{title:'人工整理的结果摘要',paragraphs:[typeof b.summary==='string'&&b.summary.trim()?mask(b.summary.trim().slice(0,4000)):'未提供，待核实']}],batches:[{id:'checks',name:'人工验收',items}]};
   j.review=create({document,...(rework?{carry:j.source}:{})}).url;save(j);return {url:j.review};
  });
 }
 const route=delivery({handle,launch,flow,read,recover,db,lookup,fail,active:()=>active,engines,roots,meter,transaction,notify});
 return route;
}
