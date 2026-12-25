import {spawn,execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdir,rm,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {request} from 'node:http';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex');
const env={...process.env,DESK30_PORT:'19320',DESK30_TEST_DIR:dir};
const base='http://127.0.0.1:19320', rounds='/api/rounds', path=rounds+'/river/r1';
let service,browser,socket;
async function start(){
  service=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','inherit']});
  await Promise.race([once(service.stdout,'data'),once(service,'exit').then(()=>{if(service.exitCode)throw Error('启动失败')})]);
}
async function stop(proc){if(proc&&proc.exitCode===null&&proc.signalCode===null){const done=once(proc,'exit');proc.kill();await done}}
function cli(...args){return new Promise((ok,fail)=>execFile(process.execPath,['cli.mjs',...args],{env},(err,out)=>{
  if(err&&err.code!==2)return fail(err);
  ok({code:err?.code||0,data:JSON.parse(out)});
}))}
async function api(url,body,code=200,headers={}){
  const res=await fetch(base+url,{method:body?'POST':'GET',headers:{'X-Review-Desk':'1','Content-Type':'application/json',Origin:base,...headers},body:JSON.stringify(body)});
  const data=await res.json();assert.equal(res.status,code,JSON.stringify(data));return data;
}
async function chrome(exe){
  const profile=resolve(dir,'profile');
  browser=spawn(exe,['--headless=new','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  let port;
  for(let i=0;i<100&&!port;i++){
    await sleep(100);
    try{port=(await readFile(resolve(profile,'DevToolsActivePort'),'utf8')).split(/\s/)[0]}catch{}
  }
  assert.ok(port,'无法启动浏览器');
  const tabs=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
  await once(socket,'open');let seq=0;
  function call(method,params={}){
    return new Promise((ok,fail)=>{
      const id=++seq;
      function listener(event){const msg=JSON.parse(event.data);if(msg.id===id){socket.removeEventListener('message',listener);msg.error?fail(Error(msg.error.message)):ok(msg.result)}}
      socket.addEventListener('message',listener);socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function js(expression){
    const r=await call('Runtime.evaluate',{expression,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);return r.result.value;
  }
  async function until(expr){for(let n=0;n<60;n++){await sleep(100);if(await js(expr))return}throw Error(expr+' '+await js('document.body.innerText'))}
  const click=selector=>js(`document.querySelector('${selector}').click()`);
  await call('Page.navigate',{url:base});
  await until('document.querySelectorAll(".grid article").length===2');
  await click('[href="#river/r1"]');
  await until('!!document.querySelector("#send")');
  await click('[data-page="1"]');
  await click('[data-v="keep"]');await click('[data-v="keep"]');
  assert.equal(await js(`document.querySelector('[data-v="keep"]').getAttribute('aria-pressed')`),'false');
  await click('[data-v="keep"]');
  await js(`const note=document.querySelector('textarea');note.value='走慢一点';note.dispatchEvent(new Event('input'));`);
  await call('Emulation.setDeviceMetricsOverride',{width:375,height:800,deviceScaleFactor:1,mobile:true});
  assert.ok(await js('document.documentElement.scrollWidth<=375'));
  await click('[data-link="B1"]');await click('[data-v="change"]');
  await until('document.querySelector("#stats").innerText.includes("建议回看") && document.querySelector("#status").innerText.includes("已保存")');
  console.log('浏览器：首页、全案、撤票、批注、关联跳转、375px 和自动保存通过');
  return async()=>{
    await call('Page.reload');await sleep(300);
    await until('!!document.querySelector("#send")');
    await js('window.confirm=()=>true');await click('#send');
    await until('document.querySelector("#status")?.innerText.includes("只读")');
    await call('Browser.close');
  };
}
await mkdir(dir);
try{
  await start();
  await api(rounds,{},403,{Origin:'https://invalid.example'});
  await api(rounds,{},403,{'X-Review-Desk':''});
  await api(rounds,{},403,{'Sec-Fetch-Site':'cross-site'});
  await new Promise((ok,fail)=>request(base,{headers:{Host:'localhost:19320'}},r=>{r.resume();r.statusCode===403?ok():fail(Error('Host'))}).on('error',fail).end());
  assert.equal((await cli('push','example.json')).data.url,base+'/#river/r1');
  await api(rounds,{document:{...(await api('/example.json')),project:'second'}});
  const r=await api(path);
  await api(rounds,{document:r.document},409);
  let submit;
  if(process.argv[2])submit=await chrome(process.argv[2]);
  else await api(path+'/draft',{version:0,answers:{...r.answers,entries:{A1:{v:'keep',note:'走慢一点'},B1:{v:'change',note:''}}}});
  await api(path+'/draft',r,409);
  assert.deepEqual((await cli('read','river','r1')).data,{project:'river',revision:'r1',submitted:null});
  assert.equal((await cli('wait','river','r1','1')).code,2);
  await stop(service);await start();
  const draft=await api(path);assert.equal(draft.answers.entries.A1.note,'走慢一点');
  const waiting=cli('wait','river','r1','15');await sleep(1100);
  if(submit)await submit();else await api(path+'/submit',{version:draft.version});
  const feedback=(await waiting).data;
  assert.deepEqual(feedback.summary.recheck,['A1']);assert.deepEqual(feedback.answers,draft.answers);
  await api(path+'/draft',{version:draft.version+1,answers:r.answers},409);
  await stop(service);await start();
  assert.deepEqual((await cli('read','river','r1')).data,feedback);
  const doc=r.document;doc.revision='r2';doc.batches[1].items[0].proposal+='修订';
  const next=await api(rounds,{document:doc,carry:'r1'});
  assert.deepEqual(next.migration.recheck.sort(),['A1','B1']);
  assert.equal((await api(rounds)).length,3);
  console.log('通过：来源限制、双项目、版本冲突、超时、重启恢复草稿与提交、CLI 回传、跨轮继承');
}finally{
  socket?.close();await stop(service);if(browser)await sleep(700);await stop(browser);
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
}
