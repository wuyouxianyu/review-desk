import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {readFileSync,rmSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {parseIntents} from './intent-store.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex'),base='http://127.0.0.1:19374';
const doc=JSON.parse(readFileSync('example.json','utf8'));
const raw=[{kind:'explicit',text:'优化阅读体验'},{kind:'inferred',text:'假设使用高饱和配色',status:'confirmed'},{kind:'question',text:'优先信息密度吗？'}];
const change='优先清楚的信息层级，不靠装饰。';
const invalid=[null,{kind:'other',text:'unknown'},{kind:'inferred',text:'x'.repeat(501)}];
assert.equal(parseIntents(invalid).items.length,0);
assert.equal(parseIntents([...raw,raw[0]]).items.length,3);
assert.equal(parseIntents(Array.from({length:10},(_,i)=>({kind:'explicit',text:String(i)}))).items.length,5);
let result,requests=[],proc;
const mock=createServer(async(req,res)=>{
  let data='';req.setEncoding('utf8');for await(const chunk of req)data+=chunk;
  const body=JSON.parse(data),chat=!!body.messages;
  requests.push(body.messages||body.input);
  const text=typeof result==='string'?result:JSON.stringify(result);
  const usage={prompt_tokens:15,completion_tokens:4,total_tokens:19};
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(chat?{choices:[{message:{content:text},finish_reason:'stop'}],usage}:{status:'completed',output_text:text,usage:{input_tokens:15,output_tokens:4,total_tokens:19}}));
});
async function start(){
  proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,DESK34_PORT:'19374',DESK34_TEST_DIR:dir},stdio:['ignore','pipe','inherit']});
  await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{throw Error('服务启动失败')})]);
}
async function stop(){if(proc&&proc.exitCode===null&&proc.signalCode===null){const exit=once(proc,'exit');proc.kill();await exit}}
async function api(path,data,expected=200){
  const r=await fetch(base+'/api/'+path,data?{method:'POST',headers:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'},body:JSON.stringify(data)}:{});
  const text=await r.text();assert.equal(r.status,expected,text.slice(0,200));
  return text.trim().split('\n').map(JSON.parse).at(-1);
}
const state=(project='river')=>api('ai/state',{project});
const context=()=>JSON.parse(requests.at(-1).at(-1).content).context;
mkdirSync(dir);mock.listen(0,'127.0.0.1');await once(mock,'listening');
try{
  await start();
  await api('ai/intentDemo',{project:'river'},400);
  const demo=await api('ai/intentDemo',{project:'intent-demo'});
  assert.deepEqual(await api('ai/intentDemo',{project:'intent-demo'}),demo);
  assert.equal(demo.history.length,1);assert.equal(demo.alignment.items.length,3);assert.equal(requests.length,0);
  const p=await api('ai/provider',{base:`http://127.0.0.1:${mock.address().port}/v1`,key:''});
  for(const protocol of ['chat','responses'])await api('ai/save',{supplier:p.id,providerStamp:p.stamp,model:'mock',protocol});
  const profiles=(await state()).profiles;
  const req={...profiles.find(m=>m.protocol==='chat'),project:'river',mode:'chat',version:0,prompt:'调整布局',files:[],align:true};
  const run=(x={},status)=>api('ai/run',{...req,...x},status);
  result={answer:'布局建议',intents:raw};
  const first=await run();assert.equal(first.done,true,first.error);assert.equal(requests.length,1);
  assert.match(requests[0][0].content,/inferred/);assert.equal(first.text,'布局建议');
  assert.equal(first.alignment.items.length,3);assert(first.alignment.items.every(i=>i.status==='pending'&&i.turnId===first.turnId));
  const [stated,guess,ask]=first.alignment.items.map(i=>i.id);
  let v=first.alignment.version;
  const decide=async(id,status,correction,expected=200)=>{
    const r=await api('ai/intent',{project:'river',version:v,id,status,correction},expected);
    if(expected===200)v=r.alignment.version;
  };
  const ref=(ids,version=v)=>({intentRef:{version,ids}});
  await run(ref([guess]),400);await decide(guess,'corrected',' ',400);await decide(guess,'corrected','x'.repeat(501),400);
  await decide(ask,'confirmed',undefined,400);await decide(stated,'confirmed');await decide(guess,'corrected',change);
  await decide(ask,'deferred');await run(ref([ask]),400);await decide(ask,'rejected');await run(ref([ask]),400);
  await run(ref([stated,stated]),400);await run(ref([guess],v-1),409);
  await api('ai/intent',{project:'river',version:v-1,id:guess,status:'pending'},409);
  await api('ai/intent',{project:'other',version:0,id:guess,status:'confirmed'},400);
  await run({project:'other',...ref([guess],0)},400);
  assert.equal(requests.length,1);assert.equal((await state()).budget.used,19);
  await stop();await start();
  assert.equal((await state()).alignment.items[1].correction,change);
  result='不遵循 JSON 格式的普通回答';
  const next=await run({...ref([stated,guess]),history:1});
  assert.deepEqual(context().confirmedIntents,[raw[0].text,change]);
  assert(!JSON.stringify(requests.at(-1)).includes(raw[1].text));assert.equal(next.text,result);assert(next.intentNotice);
  assert.equal(requests.length,2);assert.deepEqual(next.usedIntents,[raw[0].text,change]);
  await decide(guess,'pending');await run(ref([guess]),400);
  assert.deepEqual((await state()).history.at(-1).usedIntents,next.usedIntents);
  const plain=await run({align:false});assert(!('confirmedIntents' in context()));assert(!plain.intentNotice);
  result={answer:'有正文',intents:invalid};const malformed=await run();assert.equal(malformed.text,'有正文');assert(malformed.intentNotice);
  assert.equal(malformed.alignment.items.length,3);
  result={...doc,intents:[raw[1]]};
  const generated=await run({...profiles.find(m=>m.protocol==='responses'),mode:'generate',revision:'r1'});
  assert.equal(generated.done,true,generated.error);assert(!('intents' in generated.document));assert(!generated.text.includes(raw[1].text));
  assert.equal(generated.alignment.items.length,4);assert.deepEqual(await api('rounds'),[]);
  await api('rounds',{document:generated.document});const path='rounds/river/r1';const round=await api(path);
  assert.deepEqual(round.answers.entries,{});
  await api(path+'/draft',{version:0,answers:{...round.answers,entries:{A1:{v:'keep',note:'保留'}}}});await api(path+'/submit',{version:1});
  const feedback=await api(path+'/feedback');result={...doc,revision:'r2',intents:[raw[0]]};
  const revised=await run({mode:'revise',revision:'r2',from:'r1',...ref([stated],generated.alignment.version)});
  assert.equal(revised.done,true,revised.error);assert.equal(revised.document.revision,'r2');
  assert.deepEqual(context().feedback,feedback.answers);assert.deepEqual(context().confirmedIntents,[raw[0].text]);
  assert(!JSON.stringify(context().document).includes(raw[1].text));assert.deepEqual(await api(path+'/feedback'),feedback);
  assert.equal((await state('other')).alignment.items.length,0);
  assert.equal(requests.length,6);assert.equal((await state()).budget.used,6*19);
  console.log('PASS 3.4: one call, review & correct, stale/foreign refs blocked before billing, exact context, restart, fallback, both protocols, generate/revise separation');
}finally{await stop();mock.close();rmSync(dir,{recursive:true,force:true})}
