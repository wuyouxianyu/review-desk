import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {metering,normalizeUsage} from './metering.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const db=new DatabaseSync(':memory:');
const m=metering({db,transaction:f=>f()});
const spec={project:'foo',supplier:'external',model:'codex',provider:'外部执行器',mode:'cli',protocol:'cli'};
const cap={project:'foo',action:'limit',version:0,cap:2000,maxOutput:null};
m.route(cap);assert.throws(()=>m.begin({...spec,job:'j1'}),/CLI/);
m.checkCLI('foo','demo');
m.route({...cap,cap:null,version:1});
m.begin({...spec,job:'j2'}).end('ok');assert.equal(m.budget('foo').unknown,1);
m.route({action:'reconcile',project:'foo',id:'j2',input:400,output:150,confirmed:true,inRate:2,outRate:8});
assert.equal(m.budget('foo').used,550);
assert.equal(normalizeUsage({input:3,output:6,total:4}).total,9);
assert.equal(normalizeUsage({input:3,output:null,total:2}).total,null);
assert.equal(normalizeUsage({input:3,output:-1}).total,null);db.close();
const dir='test-'+randomBytes(8).toString('hex'),origin='http://127.0.0.1:19341';
let proc,mode='ok',last,hits=0,release,arrived;
const upstream=createServer(async(req,res)=>{
  let input='';for await(const chunk of req)input+=chunk;
  hits++;last=JSON.parse(input);const chat=req.url.endsWith('completions');
  if(mode==='wait'){arrived();await new Promise(ok=>release=ok)}
  const usage=mode==='missing'?undefined:chat?{prompt_tokens:120,completion_tokens:20}:{input_tokens:120,output_tokens:20,total_tokens:140};
  if(mode==='length'){
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const event of [{choices:[{delta:{content:'partial'}}]},{choices:[{finish_reason:'length'}]},{choices:[],usage}])res.write(`data: ${JSON.stringify(event)}\n\n`);
    return res.end('data: [DONE]\n\n');
  }
  const body=chat?{choices:[{message:{content:'not a proposal'},finish_reason:'stop'}],usage}:{output_text:'not a proposal',status:mode==='cut'?'incomplete':'completed',usage};
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(body));
});
async function start(){
  proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,DESK34_PORT:'19341',DESK34_TEST_DIR:dir},stdio:['ignore','pipe','inherit']});
  await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{if(!proc.killed)throw Error('server failed')})]);
}
async function stop(){if(proc?.exitCode===null&&!proc.killed){proc.kill();await once(proc,'exit')}}
async function post(path,obj,status=200){
  const res=await fetch(origin+path,{method:'POST',headers:{Origin:origin,'X-Review-Desk':'1','Content-Type':'application/json'},body:JSON.stringify(obj)});
  const s=await res.text();assert.equal(res.status,status,s);return JSON.parse(s.trim().split('\n').at(-1));
}
const ins=(action,b={},status)=>post('/internal/insights',{action,...b},status);
const ai=(action,b,status)=>post('/api/ai/'+action,b,status);
const report=project=>ins('report',{project});
const limit=(project,version,cap,maxOutput=null,status=200)=>ins('limit',{project,version,cap,maxOutput},status);
try{
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');await start();
  const provider=await ai('provider',{name:'local',base:`http://127.0.0.1:${upstream.address().port}/v1`,key:''});
  const ref={supplier:provider.id,providerStamp:provider.stamp};
  const cfg={...ref,model:'offline-test'};
  for(const protocol of ['chat','responses'])await ai('save',{...cfg,protocol});
  const [chat,resp]=(await ai('state',{project:'a'})).profiles;
  const rate={profile:chat.id,stamp:chat.stamp,inRate:5,outRate:20,version:0};
  await ins('rate',{...rate,inRate:-1},400);await ins('rate',rate);
  await limit('a',0,-1,null,400);await limit('a',0,0);await limit('a',0,50,null,409);
  const run=(profile,project='a',status=200,opts={})=>ai('run',{...ref,id:profile.id,stamp:profile.stamp,project,mode:'test',confirmed:true,...opts},status);
  assert.match((await run(chat,'a',409)).error,/预算/);
  assert.equal((await ai('probe',{...cfg,project:'a',confirmed:true})).results[0].ok,false);
  assert.equal(hits,0,'budget stopped requests before any provider call');
  await limit('a',1,5000,300);
  let r=await run(chat);assert.equal(r.usage.total,140);assert.equal(last.max_completion_tokens,300);assert.ok(Math.abs(r.cny-.001)<1e-10);
  await ins('rate',{...rate,version:1,inRate:10});await ins('rate',rate,409);
  r=await run(resp);assert.equal(last.max_output_tokens,300);assert.equal(r.budget.remaining,4720);
  assert.equal((await report('a')).totals.cny,.0026);
  assert.equal((await report('b')).records.length,0);
  mode='cut';assert.ok((await run(resp)).error);mode='ok';
  const opts={mode:'generate',version:0,files:[],prompt:'private-prompt-only',revision:'r1'};
  assert.ok((await run(chat,'a',200,opts)).error);
  const failed=await report('a');assert.equal(failed.totals.failed,2);assert.equal(failed.totals.used,560);
  assert.ok(!JSON.stringify(failed).includes(opts.prompt));assert.ok(!JSON.stringify(failed).includes('not a proposal'));
  assert.equal((await ai('state',{project:'a'})).history.length,0);
  await limit('b',0,260);
  const signal=new Promise(ok=>arrived=ok);mode='wait';const pending=run(resp,'b');
  await signal;const count=hits;assert.equal((await report('b')).budget.held,260);
  await run(chat,'b',409);assert.equal(hits,count);release();await pending;
  mode='missing';await run(chat,'a');const record=(await report('a')).records[0];assert.equal(record.total,null);assert.equal(record.cny,null);
  await run(chat,'a',409);const reconcile={confirmed:true,project:'a',input:100,output:90,id:record.id};
  await ins('reconcile',{...reconcile,project:'b'},409);await ins('reconcile',reconcile);await ins('reconcile',reconcile,409);
  assert.equal((await report('a')).budget.used,750);
  mode='ok';await run(chat);assert.equal((await report('a')).budget.used,890);
  const probe=await ai('probe',{...cfg,project:'probe',confirmed:true});assert.ok(probe.results.every(x=>x.ok));assert.equal((await report('probe')).totals.used,280);
  mode='length';assert.ok((await run(chat,'stream')).error);assert.equal((await report('stream')).totals.used,140);mode='ok';
  await limit('tiny',0,110);await run(chat,'tiny');assert.equal((await report('tiny')).budget.used,140);await run(chat,'tiny',409);
  const received=new Promise(ok=>arrived=ok);mode='wait';const blocked=run(chat,'a').catch(()=>{});await received;await stop();release();await blocked;
  await start();const after=await report('a');assert.equal(after.budget.cap,5000);assert.equal(after.budget.used,890);assert.equal(after.budget.held,0);
  assert.equal(after.records[0].state,'interrupted');assert.equal(after.budget.unknown,1);assert.equal(after.profiles[0].inRate,10);
  console.log('PASS 3.1: rates, receipts, unknowns, stop before HTTP, both protocols, concurrent reservations, CLI guard, project filtering, immutable history, restart');
}finally{release?.();await stop();upstream.closeAllConnections();upstream.close();rmSync(dir,{recursive:true,force:true})}
