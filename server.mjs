import {knowledge} from './knowledge-store.mjs';
import {metering} from './metering.mjs';
import {extras} from './extras.mjs';
import {dispatch} from './dispatch.mjs';
import {external} from './external.mjs';
import {createServer} from 'node:http';
import {workspace} from './ai.mjs';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createReview, carry} from './core.mjs';

const port=Number(process.env.DESK34_PORT || 17334);
if(!Number.isInteger(port)||port<1||port>65535) throw Error('端口无效');
const host=`127.0.0.1:${port}`, origin=`http://${host}`;
const files=new Map();
for(const [url,path,type] of [
  ['/intent-ui.mjs','intent-ui.mjs','text/javascript'],['/intent.css','intent.css','text/css'],
  ['/graph','graph.html','text/html'],['/graph-ui.mjs','graph-ui.mjs','text/javascript'],['/graph.css','graph.css','text/css'],
  ['/knowledge','knowledge.html','text/html'],['/knowledge-ui.mjs','knowledge-ui.mjs','text/javascript'],['/knowledge.css','knowledge.css','text/css'],['/knowledge-picker.mjs','knowledge-picker.mjs','text/javascript'],
  ['/insights','insights.html','text/html'],['/insights.mjs','insights.mjs','text/javascript'],['/insights.css','insights.css','text/css'],
  ['/delivery-ui.mjs','delivery-ui.mjs','text/javascript'],
  ['/dashboard.mjs','dashboard.mjs','text/javascript'],['/theme.css','theme.css','text/css'],['/shell.mjs','shell.mjs','text/javascript'],
  ['/projects','projects.html','text/html'],['/projects.mjs','projects.mjs','text/javascript'],['/tasks','tasks.html','text/html'],['/tasks.mjs','tasks.mjs','text/javascript'],
  ['/integrations','integrations.html','text/html'], ['/','index.html','text/html'], ['/app.mjs','app.mjs','text/javascript'],
  ['/core.mjs','./core.mjs','text/javascript'],
  ['/style.css','style.css','text/css'], ['/example.json','example.json','application/json']
]) files.set(url,[type,readFileSync(new URL(path,import.meta.url))]);

const testDir=process.env.DESK34_TEST_DIR;
if(testDir&&!/^test-[a-f0-9]{16}$/.test(testDir))throw Error('测试目录无效');
const dir=new URL(`./${testDir||'data'}/`,import.meta.url);
mkdirSync(dir,{recursive:true});
const db=new DatabaseSync(fileURLToPath(new URL('desk.sqlite',dir)));
db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS rounds (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL, revision TEXT NOT NULL,
  document TEXT NOT NULL, draft TEXT NOT NULL, migration TEXT,
  version INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL,
  submitted TEXT, snapshot TEXT, UNIQUE(project,revision)
) STRICT;`);
const now=()=>new Date().toISOString();
const json=JSON.stringify, parse=JSON.parse;
function fail(status,message){throw Object.assign(Error(message),{status})}
function check(fn){try{return fn()}catch(e){fail(400,e.message)}}
function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
function lookup(project,revision){
  const row=db.prepare('SELECT * FROM rounds WHERE project=? AND revision=?').get(project,revision);
  if(!row) fail(404,'找不到该轮次');
  return row;
}
function create(body){
  const review=check(()=>createReview(body.document));
  const {project,revision}=review.doc;
  if(db.prepare('SELECT 1 FROM rounds WHERE project=? AND revision=?').get(project,revision)) fail(409,'该项目轮次已存在，请使用新的 revision');
  let draft=review.empty(), migration=null;
  if(body.carry!==undefined){
    if(typeof body.carry!=='string') fail(400,'请指定来源轮次');
    const prev=lookup(project,body.carry);
    if(!prev.snapshot) fail(409,'只能继承已提交的轮次');
    const old=createReview(parse(prev.document));
    const {state,...details}=check(()=>carry(old,parse(prev.snapshot),review));
    draft=state;
    migration={from:body.carry,...details,removed:old.ids.filter(id=>!review.item(id))};
  }
  const time=now();
  db.prepare('INSERT INTO rounds(project,revision,document,draft,migration,created,updated) VALUES(?,?,?,?,?,?,?)')
    .run(project,revision,json(review.doc),json(draft),json(migration),time,time);
  return {project,revision,url:`${origin}/#${project}/${revision}`,migration};
}
function list(){
  return db.prepare('SELECT * FROM rounds ORDER BY id DESC').all().map(row=>{
    const {project,revision,created,updated,submitted}=row;
    const review=createReview(parse(row.document));
    const {selected,total}=review.summary(parse(row.snapshot||row.draft));
    return {project,revision,created,updated,submitted,name:review.doc.name,title:review.doc.title,selected,total};
  });
}
function api(path,write,body){
  if(path==='/api/rounds') return write?create(body):list();
  const match=/^\/api\/rounds\/([\w-]+)\/([\w-]+)(?:\/(draft|submit|feedback))?$/.exec(path);
  if(!match) fail(404,'地址不存在');
  const [,project,revision,action]=match;
  const row=lookup(project,revision);
  const {version,submitted}=row;
  if(!write&&!action) return {version,submitted,document:parse(row.document),answers:parse(row.snapshot||row.draft),migration:parse(row.migration)};
  if(!write&&action==='feedback'){
    if(!submitted) return {project,revision,submitted:null};
    const review=createReview(parse(row.document)), answers=parse(row.snapshot);
    return {project,revision,submitted,answers,summary:review.summary(answers),report:review.report(answers)};
  }
  if(!write||!['draft','submit'].includes(action)) fail(405,'请求方法错误');
  if(submitted||version!==body.version) fail(409,'轮次已提交或其他窗口已更新。请导出本页意见后重新加载，核对差异。');
  const time=now();
  if(action==='draft'){
    const answers=check(()=>createReview(parse(row.document)).validate(body.answers));
    db.prepare('UPDATE rounds SET draft=?,updated=?,version=version+1 WHERE id=?').run(json(answers),time,row.id);
  }else{
    tasks.verify(row);
    db.prepare('UPDATE rounds SET snapshot=draft,submitted=?,updated=?,version=version+1 WHERE id=?').run(time,time,row.id);
  }
  return {version:version+1,submitted:action==='submit'?time:null};
}
async function payload(req){
  const chunks=[];let size=0;
  for await(const chunk of req){
    if((size+=chunk.length)>8*1024*1024) fail(413,'请求超过 8 MiB');
    chunks.push(chunk);
  }
  const body=check(()=>parse(Buffer.concat(chunks).toString('utf8')));
  if(!body||typeof body!=='object'||Array.isArray(body)) fail(400,'需要 JSON 对象');
  return body;
}
const meter=metering({db,transaction});
const subscribers=new Set();
function notify(){for(const client of subscribers)if(!client.destroyed&&!client.writableEnded){if(!client.write('data: updated\n\n'))client.end()}}
const tasks=dispatch({db,fail,transaction,create,testDir,lookup,list,meter,notify});
const library=knowledge({db,transaction});
const ai=workspace({db,lookup,meter,library,transaction});
files.set('/studio.mjs',['text/javascript',readFileSync(new URL('./studio.mjs',import.meta.url))]);
const extra=extras({db,dir,lookup,transaction,fail,origin});
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
  try{
    const h=req.headers,path=/^\/graph\?project=[a-zA-Z0-9][\w-]{0,63}(?:&source=[a-zA-Z0-9][\w-]{0,63})?$/.test(req.url)?'/graph':req.url.replace(/^(\/(?:tasks|insights|knowledge)?)\?project=[a-zA-Z0-9][\w-]{0,63}$/,'$1'),write=req.method==='POST';
    if(h.host!==host||(h.origin!==undefined&&h.origin!==origin)||
      (h['sec-fetch-site']&&!['same-origin','none'].includes(h['sec-fetch-site']))) fail(403,'拒绝非本地同源请求');
    if(!write&&req.method!=='GET') fail(405,'只支持 GET / POST');
    if(path.startsWith('/api/v1/')||path==='/openapi.json'){
      if(write&&!/^application\/json(?:;|$)/i.test(h['content-type']||''))fail(415,'请使用 application/json');
      if(write&&h['sec-fetch-site']&&!h.origin)fail(403,'需要同源请求');
      const data=external({path,write,body:write?await payload(req):null,origin,api,list,lookup,transaction,create,fail,res});
      return res.end(json(data));
    }
    if(write&&(!/^application\/json(?:;|$)/i.test(h['content-type']||'')||h['x-review-desk']!=='1'||(h['sec-fetch-site']&&!h.origin))) fail(403,'需要同源 JSON 写请求');
    if(!write&&path==='/events'){
      if(h.accept!=='text/event-stream'||subscribers.size>=64)fail(400,'请用本机工作台订阅');
      res.setHeader('Content-Type','text/event-stream');res.write('data: connected\n\n');
      subscribers.add(res);res.on('close',()=>subscribers.delete(res));return;
    }
    if(!write&&files.has(path)){
      const [type,data]=files.get(path);
      res.setHeader('Content-Type',type+'; charset=utf-8');res.end(data);return;
    }
    if(write&&h.origin!==origin) fail(403,'需要本机来源');
    const body=write?await payload(req):null;
    if(write&&path==='/internal/knowledge')return res.end(json(library.route(body)));
    if(write&&path==='/internal/insights')return res.end(json(meter.route(body)));
    if(write&&path==='/internal/desk')return res.end(json(extra(body)));
    if(path==='/internal/tasks'){
      if(!write||h.origin!==origin)fail(403,'仅限本机工作台');
      res.end(json(tasks(body)));return;
    }
    if(path.startsWith('/api/ai/'))return await ai(path.slice(8),body,res);
    const result=write?transaction(()=>api(path,true,body)):api(path,false);
    if(write&&path.endsWith('/submit')){const [, , ,p,r]=path.split('/');tasks.submitted(p,r)}
    res.end(json(result));
  }catch(e){
    if(res.headersSent)return res.destroy();
    if(req.url.startsWith('/api/ai/')&&!e.safe)e={status:e.status||500,message:'请求无效或服务异常'};
    res.statusCode=e.status||500;
    res.end(json({error:e.status?e.message:'数据库或服务异常，请查看终端'}));
  }
});
server.on('error',e=>{
  console.error(e.code==='EADDRINUSE'?`端口已占用，如已启动请打开 ${origin}/`:e);
  process.exitCode=1;
});
server.listen(port,'127.0.0.1',async()=>{
  meter.recover();
  tasks.recover();
  console.log('审核工作台 '+origin+'/');
  if(process.platform==='win32'&&process.argv.includes('--open')){
    const {execFile}=await import('node:child_process');
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/'],err=>{
      if(err)console.error('请手动打开上面的地址');
    });
  }
});
