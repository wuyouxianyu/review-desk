import {queue} from './delivery-ui.mjs';
import {context} from './shell.mjs';
const filter=new URLSearchParams(location.search).get('project');if(filter)document.getElementById('project').value=filter;
const el=id=>document.getElementById(id),val=id=>el(id).value,show=(id,s)=>el(id).textContent=s;
const stages={running:'正在执行',stopping:'正在停止',finished:'正常退出 · 未判定通过',stopped:'已停止',interrupted:'服务中断 · 请核查进程',timeout:'已超时',failed:'执行失败',limit:'超出输出上限'};
const names={demo:'本机演示 · 免费',codex:'Codex · 只读分析',claude:'Claude Code · 文本分析'};
let current,roots=[],busy=false,seq=0;
async function request(action,data={}){
 const r=await fetch('/internal/tasks',{method:'POST',headers:{'X-Review-Desk':'1','Content-Type':'application/json'},body:JSON.stringify({action,...data})});const body=await r.json();if(!r.ok)throw Error(body.error);return body;
}
function dirs(){const demo=val('engine')==='demo';el('root').replaceChildren(...(demo?[new Option('演示区 · 不读工程','demo')]:roots.map(p=>new Option(p,p))));show('hint',demo?'本机模拟，不访问工程、模型或网络。':'仅对可信工程使用。实际权限取决于本机 CLI，可能外发内容并计费。')}
function draw(j){
 context(j.project);const changed=current?.id!==j.id;current=j;el('empty').hidden=true;el('detail').hidden=false;
 const running=['running','stopping'].includes(j.state);
 const elapsed=j.state==='interrupted'?null:Math.max(0,(running?Date.now():Date.parse(j.end))-Date.parse(j.start));
 show('state',j.review?'已转人工验收':stages[j.state]);show('meta',`执行耗时 ${Number.isFinite(elapsed)?(elapsed/1000).toFixed(2)+' 秒':'未知'} · ${names[j.engine]} · ${j.root} · 超时 ${j.timeout}s · ${j.id}${j.parent?' · 重试自 '+j.parent:''}`);
 show('spec',j.prompt+'\n'+j.criteria);show('log',[(j.issues||[]).join('\n'),j.log].filter(Boolean).join('\n')||'暂无进程日志');show('output',j.output||'暂无标准输出');
 el('stop').hidden=!running;el('retry').hidden=!!j.graph||running||j.state==='finished';el('acceptBox').hidden=!!j.graph||j.state!=='finished'||!!j.review;
 if(changed)el('summary').value='';el('review').hidden=!j.review;if(j.review)el('review').href=j.review;
}
async function refresh(id){
 const n=++seq;const data=await request('list');if(n!==seq)return;
 const prior=val('engine'),dir=val('root');roots=data.roots;
 el('engine').replaceChildren(...Object.keys(names).map(k=>{const o=new Option(names[k]+(data.engines.includes(k)?'':' · 未启用'),k);o.disabled=!data.engines.includes(k);return o}));
 if(data.engines.includes(prior))el('engine').value=prior;dirs();if(roots.includes(dir)&&prior!=='demo')el('root').value=dir;
 const list=el('history');list.replaceChildren(...data.jobs.filter(j=>!filter||j.project===filter||j.id===id).map(x=>new Option(`${x.project} · ${new Date(x.start).toLocaleString()} · ${stages[x.state]}`,x.id)));
 if([...list.options].some(o=>o.value===id))list.value=id;
 if(list.value){const j=await request('get',{id:list.value});if(n===seq)draw(j)}
}
async function action(fn){if(busy)return;busy=true;show('status','');try{await fn()}catch(e){show('status',e.message)}finally{busy=false}}
async function launch(retry){
 const j=retry?current:{project:val('project'),prompt:val('prompt'),criteria:val('criteria'),root:val('root'),engine:val('engine'),timeout:Number(val('timeout'))};
 if(!confirm(`${retry?'重试原任务（不使用左侧编辑）':'派发新任务'} · ${j.project}\n${names[j.engine]} · ${j.root} · ${j.timeout}s\n${j.prompt}\n${j.criteria}\n${j.engine==='demo'?'仅本机演示。':'将启动外部 CLI，任务及工程资料可能发送至其模型服务并产生费用，超时不保证免计费。'}\n确认本次授权？`))return;
 const r=await request(retry?'retry':'start',{...(retry?{id:j.id}:j),confirmed:true});if(filter&&filter!==j.project){location.href='/tasks#'+r.id;return}await refresh(r.id);
}
el('engine').onchange=dirs;el('history').onchange=el('refresh').onclick=()=>action(()=>refresh(val('history')));
el('start').onclick=()=>action(()=>launch(false));el('retry').onclick=()=>action(()=>launch(true));
el('stop').onclick=()=>action(async()=>{await request('stop',{id:current.id});await refresh(current.id)});
el('accept').onclick=()=>action(async()=>{if(!confirm('任务要求、验收点和摘要将对本机接入方可见。创建待审轮次？'))return;const r=await request('accept',{id:current.id,summary:val('summary'),confirmed:true});location.href=r.url});
await action(()=>refresh(location.hash.slice(1)));
setInterval(()=>{if(!busy&&current&&['running','stopping'].includes(current.state))action(async()=>{const j=await request('get',{id:current.id});if(j.state!==current.state)await refresh(j.id);else draw(j)})},500);

queue(request);
