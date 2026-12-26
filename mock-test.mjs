import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex'),base='http://127.0.0.1:19322';
const doc=JSON.parse(readFileSync('example.json','utf8'));
const key='mock-'+randomBytes(12).toString('hex');
let hits=0;let behavior='ok',last,closed=false;
const mock=createServer(async(req,res)=>{
  let raw='';req.setEncoding('utf8');for await(const chunk of req)raw+=chunk;
  hits++;
  if(req.method==='GET'){assert.equal(req.url,'/v1/models');assert.equal(req.headers.authorization,'Bearer '+key);return res.end(JSON.stringify({data:[{id:'local-model'},{id:'other'},{id:'other'}]}))}
  if(typeof behavior==='object'){res.writeHead(behavior.status);return res.end(JSON.stringify({error:{code:behavior.code,message:key}}))}
  const body=JSON.parse(raw),chat=req.url.endsWith('/chat/completions');
  const messages=chat?body.messages:body.input;
  last={messages,url:req.url,authorized:req.headers.authorization===`Bearer ${key}`,anonymous:!req.headers.authorization};
  if(behavior==='fail'){res.writeHead(401);return res.end(key)}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const send=o=>res.write('data: '+JSON.stringify(o)+'\r\n\r\n');
  const delta=text=>send(chat?{choices:[{delta:{content:text}}]}:{type:'response.output_text.delta',delta:text});
  const context=messages.length>1?JSON.parse(messages.at(-1).content).context:null;
  const result=structuredClone(doc);
  if(context?.feedback){result.revision='r2';result.batches[1].items[0].proposal='当天 13:00 确认。'}
  const text=behavior==='echo'?key:behavior==='invalid'?'{"answers":{}}':messages[0].content.includes('严格 JSON')?JSON.stringify(result):'联通正常';
  delta(text.slice(0,4));
  if(behavior==='slow'){res.once('close',()=>closed=true);return}
  await sleep(15);delta(text.slice(4));
  if(behavior!=='cut'){
    if(chat){send({choices:[],usage:{prompt_tokens:20,completion_tokens:4,total_tokens:24}});res.write('data: [DONE]\n\n')}
    else send({type:'response.completed',response:{status:'completed',usage:{input_tokens:20,output_tokens:4,total_tokens:24}}});
  }
  res.end();
});
const post=(path,data,signal)=>fetch(base+'/api/'+path,{method:'POST',signal,headers:{Origin:base,'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify(data)});
async function api(path,data,status=200){
  const res=data?await post(path,data):await fetch(base+'/api/'+path);
  const text=await res.text();assert.ok(!text.includes(key));assert.equal(res.status,status,text);return JSON.parse(text);
}
const state=()=>api('ai/state',{project:'river'});
async function run(data){
  const response=await post('ai/run',data),raw=await response.text();
  assert.ok(!raw.includes(key));return raw.trim().split('\n').map(JSON.parse).at(-1);
}
mkdirSync(dir);
mock.listen(0,'127.0.0.1');await once(mock,'listening');
const service=spawn(process.execPath,['server.mjs'],{env:{...process.env,DESK33_PORT:'19322',DESK33_TEST_DIR:dir},stdio:['ignore','pipe','pipe']});
let logs='';for(const pipe of [service.stdout,service.stderr])pipe.on('data',s=>logs+=s);
try{
  await Promise.race([once(service.stdout,'data'),once(service,'exit').then(()=>{throw Error('启动失败')})]);
  const cfg={base:`http://127.0.0.1:${mock.address().port}/v1`,protocol:'responses',model:'local-model',name:'本机模拟',key};
  const p=await api('ai/provider',cfg);
  const ref={supplier:p.id,providerStamp:p.stamp};Object.assign(cfg,ref);delete cfg.key;
  assert.deepEqual((await api('ai/models',ref)).ids,['local-model','other']);
  await api('ai/probe',cfg,400);assert.equal(hits,1);
  const probe=()=>api('ai/probe',{...cfg,confirmed:true});
  assert.deepEqual((await probe()).results.map(x=>x.ok),[true,true]);assert.equal(hits,3);
  for(const [status,code,match] of [[404,'model_not_found','模型不存在'],[404,'route_not_found','路由不存在'],[404,'','不确定'],[401,'','认证'],[403,'','权限'],[429,'','限流']]){
    behavior={status,code};const r=await probe();assert.ok(r.results[0].error.includes(match));
  }
  behavior='ok';await api('ai/save',cfg);
  const profile=(await state()).profiles[0];
  const before=hits;await api('ai/run',{...profile,mode:'test'},400);assert.equal(before,hits);
  const test={...profile,mode:'test',confirmed:true};
  assert.equal((await run(test)).usage.input,20);assert.equal(last.messages.length,1);assert.ok(last.authorized);
  await api('ai/rules',{project:'river',version:0,rules:'不收费'});
  const req={...profile,mode:'generate',project:'river',revision:'r1',prompt:'设计路线',files:[{name:'路线.md',text:'沿河'}],version:1};
  for(behavior of ['fail','echo','invalid','cut'])assert.ok((await run(req)).error);
  behavior='slow';const abort=new AbortController();
  const reader=(await post('ai/run',req,abort.signal)).body.getReader();
  let buffer='';while(!buffer.includes('delta'))buffer+=new TextDecoder().decode((await reader.read()).value);
  abort.abort();for(let i=0;i<50&&!closed;i++)await sleep(20);assert.ok(closed);
  assert.deepEqual(await api('rounds'),[]);assert.equal((await state()).history.length,0);
  behavior='ok';const generated=await run(req);
  assert.equal(last.url,'/v1/responses');assert.ok(last.messages[0].content.includes('不收费'));assert.ok(last.messages[1].content.includes('沿河'));
  assert.equal(generated.document.project,'river');await api('rounds',{document:generated.document});
  const path='rounds/river/r1',first=await api(path);assert.deepEqual(first.answers.entries,{});
  const revise={...req,mode:'revise',from:'r1',revision:'r2',files:[]};
  await api('ai/run',revise,400);
  const entries={A1:{v:'keep',note:''},A2:{v:'alt',note:'逛花市'},B1:{v:'change',note:'提前一小时'},B2:{v:'later',note:''}};
  await api(path+'/draft',{version:0,answers:{...first.answers,entries}});await api(path+'/submit',{version:1});
  const feedback=await api(path+'/feedback');assert.equal(feedback.summary.selected,4);
  await api('ai/save',{...cfg,model:'other',protocol:'chat',name:'聊天'});const chat=(await state()).profiles.find(p=>p.protocol==='chat');
  const next=await run({...revise,...chat});assert.equal(next.usage.output,4);assert.equal(last.url,'/v1/chat/completions');assert.ok(last.authorized);
  assert.deepEqual(JSON.parse(last.messages.at(-1).content).context.feedback,feedback.answers);
  await api('rounds',{document:next.document,carry:'r1'});
  const second=await api('rounds/river/r2');assert.deepEqual(second.migration.recheck.sort(),['A1','B1']);
  assert.equal(second.answers.entries.B1.v,'');assert.equal(second.answers.entries.A2.v,'alt');assert.equal(second.answers.entries.B2.v,'later');
  assert.deepEqual(await api(path+'/feedback'),feedback);
  await api('ai/provider',{...ref,name:'已变更',key:'',base:cfg.base+'/new'});
  const changed=(await state()).profiles.find(p=>p.id===chat.id);assert.ok(!changed.hasKey);
  await run({...changed,mode:'test',confirmed:true});assert.ok(last.anonymous);
  await api('ai/run',{...chat,mode:'test'},400);
  for(const f of readdirSync(dir))assert.ok(!readFileSync(dir+'/'+f).includes(key));assert.ok(!logs.includes(key));
  console.log('本机 mock 通过：双协议、流式用量、失败/截断/回显/取消、密钥隔离、生成→四项审核→提交→修订→carry、旧快照不变');
}finally{
  mock.close();mock.closeAllConnections();if(service.exitCode===null){const exit=once(service,'exit');service.kill();await exit}
  rmSync(dir,{recursive:true,maxRetries:6,retryDelay:250});
}
