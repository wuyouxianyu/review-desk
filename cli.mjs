import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
const port=Number(process.env.DESK33_PORT||17333);
const base=`http://127.0.0.1:${port}`;
const usage=`node cli.mjs push 文件.json [--carry 来源轮次]
node cli.mjs read 项目 轮次
node cli.mjs wait 项目 轮次 [超时秒数，默认 300]`;
async function request(path,body,timeout=10000){
  const response=await fetch(base+'/api/rounds'+path,{
    redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Origin:base,'Content-Type':'application/json','X-Review-Desk':'1'},
    method:body?'POST':'GET',body:body?JSON.stringify(body):undefined
  });
  const data=await response.json();
  if(!response.ok) throw Error(data.error||String(response.status));
  return data;
}
async function main([cmd,a,b,c,...extra]){
  if(extra.length||!a) throw Error(usage);
  if(cmd==='push'&&((!b&&!c)||(b==='--carry'&&c))){
    const document=JSON.parse((await readFile(a,'utf8')).replace(/^\uFEFF/,''));
    return request('',{document,carry:c});
  }
  const seconds=Number(c??300);
  if(!['read','wait'].includes(cmd)||!b||![a,b].every(x=>/^[\w-]+$/.test(x))||
    (cmd==='read'&&c!==undefined)||!Number.isSafeInteger(seconds)||seconds<1||seconds>86400) throw Error(usage);
  const deadline=performance.now()+seconds*1000;
  while(performance.now()<deadline){
    let result;
    try{result=await request(`/${a}/${b}/feedback`,null,Math.max(1,Math.ceil(Math.min(10000,deadline-performance.now()))))}
    catch(e){if(e.name==='TimeoutError'&&cmd==='wait'&&performance.now()>=deadline-1)break;throw e}
    if(result.submitted||cmd==='read')return result;
    await sleep(Math.min(800,Math.max(0,deadline-performance.now())));
  }
  process.exitCode=2;
  return {project:a,revision:b,submitted:null,timeout:true};
}
try{console.log(JSON.stringify(await main(process.argv.slice(2)),null,2))}
catch(e){console.error(e.message,e.cause?.message||'');process.exitCode=1}
