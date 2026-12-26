import {context} from './shell.mjs';
const $=id=>document.getElementById(id);
const fmt=n=>n==null?'—':n.toLocaleString('zh-CN');
const amount=x=>x==null?'未计价':x>0&&x<.000001?'< ¥0.000001':`¥${x.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6})}`;
const duration=ms=>ms==null?'—':ms<1000?`${ms} ms`:ms<60000?`${(ms/1000).toFixed(2)} 秒`:`${Math.floor(ms/60000)} 分 ${Math.floor(ms/1000)%60} 秒`;
const ratio=(a,b)=>b?`${(a/b*100).toFixed(1)}%`:'—';
const date=n=>new Date(n).toLocaleString('zh-CN',{hour12:false});
const node=(t,x,c='')=>{const v=document.createElement(t);v.textContent=x;v.className=c;return v};
const el=(name,...items)=>{const v=document.createElement(name);v.append(...items);return v};
const link=(text,url)=>{const a=node('a',text);a.href=url;return a};
const note=s=>node('span',s,'fine');
const value=id=>$(id).value===''?null:Number($(id).value);
const types={chat:'讨论',generate:'生成全案',revise:'修订',test:'连接测试',probe:'协议探测',cli:'外部执行器'};
const states={ok:'成功',stopped:'停止',running:'执行中',stopping:'停止中',failed:'失败',finished:'正常退出',interrupted:'中断',timeout:'超时',limit:'超限'};
const qs=new URLSearchParams(location.search),initial=qs.get('project')||null;
let data,tab='calls',take=30,busy=false,editing;
async function request(action,body={}){
  const r=await fetch('/internal/insights',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify({action,...body})});
  const parsed=await r.json();if(!r.ok)throw Error(parsed.error);return parsed;
}
async function act(fn){
  if(busy)return;busy=true;$('notice').textContent='';$('notice').className='';
  $('scope').disabled=true;
  try{await fn()}catch(err){
    const out=$('fix').open?$('fixError'):$('notice');out.textContent=err.message;out.className='warn';
    if(data)$('scope').value=data.project??'';
  }finally{busy=false;$('scope').disabled=false}
}
function priceForm(){
  const p=data.profiles.find(x=>x.id===$('profile').value);
  $('prices').hidden=!p;$('noModels').hidden=!!p;$('priceHelp').hidden=!p;
  $('inRate').value=p?.inRate??'';$('outRate').value=p?.outRate??'';
}
function showBudget(b){
  const box=$('overview'),tag=$('budgetTag');box.replaceChildren();tag.className='pill';$('limits').hidden=!b;
  if(!b){
    tag.textContent='按项目设置';
    box.append(node('p','选择一个项目，查看已用、预留及剩余额度。'),link('设置 work 项目预算 →','/insights?project=work'));
    return;
  }
  $('cap').value=b.cap??'';$('maxOutput').value=b.maxOutput??'';
  const warn=b.cap!=null&&(b.unknown||!b.remaining||b.remaining<=b.cap*.2);
  tag.textContent=b.cap==null?(b.maxOutput==null?'未设上限':'仅限制输出'):b.unknown?'待核账':b.used>b.cap?'已超预算':!b.remaining?'暂无余额':warn?'剩余不足 20%':'已启用';
  if(warn)tag.classList.add('warn');
  box.append(node('div',`${fmt(b.used)} / ${b.cap==null?'不限':fmt(b.cap)}`,'big'));
  if(b.cap!=null){const bar=document.createElement('progress');bar.max=b.cap||1;bar.value=b.cap?Math.min(b.cap,b.used+b.held):1;bar.setAttribute('aria-label','已用及预留占比');box.append(bar)}
  box.append(note(`已预留 ${fmt(b.held)}　·　${b.cap==null?'未设累计额度':b.unknown?'暂停新调用':`可用 ${fmt(b.remaining)}`}　·　待核账 ${b.unknown} 笔`));
}
function performancePanel(s){
  const done=s.finished+s.failed;
  $('performance').replaceChildren(node('div',`${ratio(s.finished,done)} 正常退出`,'big'),note(`已结束 ${done} 次　·　其中 ${s.failed} 次异常或停止　·　运行中 ${s.running} 次`));
  const bar=document.createElement('progress');bar.max=done||1;bar.value=s.finished;bar.setAttribute('aria-label','进程正常退出率');$('performance').append(bar);
  $('kpis').replaceChildren(...[['累计执行',duration(s.totalMs)],['平均耗时',duration(s.avgMs)],['待人工验收',fmt(s.waiting)],['返工 / 重试',`${s.reworks} / ${s.retries}`],['验收通过',fmt(s.accepted)],['一次通过率',ratio(s.firstPassed,s.firstReviewed)]].map(([k,v])=>el('div',note(k),node('strong',v))));
}
function fill(){
  const {project,projects,profiles,budget,totals:t,efficiency:{summary:s}}=data;
  context(project);$('tasks').href=project?`/tasks?project=${project}`:'/tasks';
  const set=new Set(['work',...projects]);if(project)set.add(project);
  $('scope').replaceChildren(new Option('全部项目',''),...[...set].map(x=>new Option(x,x)));$('scope').value=project??'';
  const old=$('profile').value;
  $('profile').replaceChildren(...profiles.map(x=>new Option(`${x.provider} / ${x.model} · ${x.name}`,x.id)));
  if(profiles.some(x=>x.id===old))$('profile').value=old;
  priceForm();showBudget(budget);performancePanel(s);
  const items=[['已计价小计',t.priced?amount(t.cny):'—',`估算 ${t.priced} 笔 · 未计价 ${t.unpriced} 笔`],['已知 Token',fmt(t.used),`总量未知 ${t.unknown} 笔 · 进行中 ${t.running} 笔`],['模型与 CLI 调用',fmt(data.records.length),`未成功 ${t.failed} 次 · 累计 ${duration(t.ms)}`],['一次验收通过率',ratio(s.firstPassed,s.firstReviewed),`首轮通过 ${s.firstPassed} / 已提交 ${s.firstReviewed}`]];
  $('totals').replaceChildren(...items.map(([k,v,h])=>el('section',node('span',k),node('strong',v),node('p',h))));
  $('asof').textContent='累计至 '+date(Date.now());take=30;ledger();
}
const cell=v=>el('td',v);
function status(r){return node('span',states[r.state]??r.state,'pill'+(['ok','finished','running'].includes(r.state)?'':' warn'))}
function callRow(r){
  const source=el('div',r.provider+' / '+r.model,note(`${types[r.mode]??r.mode} · ${r.protocol}${r.reconciled?' · 人工补录':''}`));
  const cost=cell(r.state==='running'?'—':amount(r.cny));
  if(r.state!=='running'&&(r.total==null||r.input==null||r.output==null)){
    const fix=node('button','核账');fix.onclick=()=>correct(r);cost.append(' ',fix);
  }
  const row=el('tr',cell(el('div',date(r.start),note(r.project))),cell(source),cell(status(r)),cell(fmt(r.input)),cell(fmt(r.output)),cell(fmt(r.total)),cell(duration(r.ms)),cost);
  row.title=`输入预估 ${fmt(r.estimate)} · 输出上限 ${fmt(r.outputCap)} · 调用时单价 ${r.inRate??'—'} / ${r.outRate??'—'}`;return row;
}
function jobRow(r){
  const kind=[r.rework?'返工':'',r.retry?'重试':''].filter(Boolean).join(' / ')||'首轮';
  const verdict=!r.review?'未转审':r.accepted==null?'待验收':r.accepted?'全部通过':'未全部通过';
  return el('tr',cell(el('div',date(r.start),note(r.project))),cell(link(`${r.engine} · ${r.id.slice(0,8)}`,`/tasks#${r.id}`)),cell(kind),cell(status(r)),cell(duration(r.ms)),cell(duration(r.waitMs)),cell(verdict));
}
function ledger(){
  const calls=tab==='calls';$('calls').setAttribute('aria-pressed',String(calls));$('jobs').setAttribute('aria-pressed',String(!calls));
  const rows=calls?data.records:data.efficiency.rows;
  const heads=calls?['开始 / 项目','供应商 / 模型','状态','输入','输出','Token 总计','耗时','费用估算']:['开始 / 项目','任务','类型','进程','执行耗时','验收等待','人工结论'];
  $('thead').replaceChildren(el('tr',...heads.map(h=>node('th',h))));
  $('list').replaceChildren(...rows.slice(0,take).map(calls?callRow:jobRow));
  $('empty').textContent=rows.length?'':calls?'暂无调用记录。讨论、生成、修订、连接测试、协议探测及外部 CLI 会在这里记账。':'暂无执行记录。先到「任务与交付」运行一次免费模拟。';
  $('more').hidden=rows.length<=take;
  $('note').textContent=calls?'未计价不等于免费。外部 CLI 无可靠用量回执，可凭账单补录。导出仅含统计字段，不含提示词、输出或密钥。':'模拟任务不调用模型，耗时纳入统计，不产生 Token 账单。点击任务编号可查看原始记录。';
  const groups=new Map();
  for(const r of rows){
    const key=calls?`${r.provider} / ${r.model}`:r.engine;
    const g=groups.get(key)??{n:0,tokens:0,charged:0,cost:0,ms:0,count:0,failed:0};g.n++;
    if(calls){g.tokens+=r.total??0;if(r.cny!=null){g.charged++;g.cost+=r.cny}}
    else if(!['running','stopping'].includes(r.state)){if(r.ms!=null){g.count++;g.ms+=r.ms}if(r.state!=='finished')g.failed++}
    groups.set(key,g);
  }
  $('group').replaceChildren(...[...groups].map(([key,g])=>el('div',node('b',key),note(calls?`${g.n} 次 · 已知 ${fmt(g.tokens)} Token · ${g.charged?amount(g.cost):'未计价'}`:`${g.n} 次 · 异常/停止 ${g.failed} 次 · 平均 ${duration(g.count?Math.round(g.ms/g.count):null)}`))));
}
async function refresh(project,msg=''){
  data=await request('report',{project});fill();$('notice').textContent=msg;
  history.replaceState(null,'',project?`/insights?project=${project}`:'/insights');
}
function correct(r){
  editing=r;$('fixError').textContent='';$('resolve').reset();$('fixTarget').textContent=`${r.project} · ${r.model} · ${date(r.start)} · 已知总量 ${fmt(r.total)}`;
  for(const [id,k] of [['manualIn','input'],['manualOut','output']]){$(id).value=r[k]??'';$(id).readOnly=r[k]!=null}
  $('manualRate').hidden=r.inRate!=null;$('fix').showModal();
}
$('cancel').onclick=()=>$('fix').close();
$('resolve').onsubmit=e=>{e.preventDefault();act(async()=>{
  await request('reconcile',{id:editing.id,project:editing.project,confirmed:true,input:value('manualIn'),output:value('manualOut'),inRate:value('rateA'),outRate:value('rateB')});
  $('fix').close();await refresh(data.project,'已补录，累计用量已更新。');
})};
$('profile').onchange=priceForm;
$('prices').onsubmit=e=>{e.preventDefault();act(async()=>{
  const p=data.profiles.find(x=>x.id===$('profile').value);
  await request('rate',{profile:p.id,stamp:p.stamp,version:p.version,inRate:value('inRate'),outRate:value('outRate')});
  await refresh(data.project,'模型单价已保存，历史费用不变。');
})};
$('limits').onsubmit=e=>{e.preventDefault();act(async()=>{
  await request('limit',{project:data.project,version:data.budget.version,cap:value('cap'),maxOutput:value('maxOutput')});
  await refresh(data.project,'预算已保存，对后续调用生效。');
})};
$('scope').onchange=()=>act(()=>refresh($('scope').value||null));
$('refresh').onclick=()=>act(()=>refresh(data?data.project:initial));
for(const id of ['calls','jobs'])$(id).onclick=()=>{if(data){tab=id;take=30;ledger()}};
$('more').onclick=()=>{take+=30;ledger()};
$('download').onclick=()=>{
  if(!data)return;
  const {profiles,projects,...summary}=data;
  const a=link('下载',URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)],{type:'application/json'})));
  a.download=`Review-Desk-${data.project??'all'}-${Date.now()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
await act(()=>refresh(initial));
