import {context} from './shell.mjs';

const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{
 const e=document.createElement(tag);
 if(text!=null)e.textContent=text;
 if(cls)e.className=cls;
 return e;
};
const show=(id,text)=>{$(id).textContent=text};
const query=new URLSearchParams(location.search);
let project=query.get('project')||'work', board, config, draft=[], preview, revision=0;
let epoch=0, loading=false, pending=false, busy=false, dirty=false, stale=false, selected='';
const labels={waiting:'等待中',queued:'已排队',running:'执行中',review:'待验收',done:'已通过',halted:'已停止',manual:'需人工处理',cancelled:'已撤销',blocked:'已阻塞'};
const cancellable=n=>['waiting','queued','running','review'].includes(n.state);
const time=ms=>new Date(ms).toLocaleString('zh-CN',{hour12:false});
const list=items=>items.join('、')||'无';
const risk=engine=>engine==='demo'?'本机演示，不读取工程，不外发、不计费。':'将启动外部 CLI，任务、批注及工程内容可能外发至模型服务并产生费用。返工可能再次计费，超时不保证免费。';
async function api(action,data){
 const response=await fetch('/internal/tasks',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify({action,...data})});
 const result=await response.json();
 if(!response.ok||result.error)throw Error(result.error||`请求失败（${response.status}）`);
 return result;
}

// 每轮只取前置已在上一轮或更早排入的节点。
function layers(nodes){
 const placed=new Set(), rows=[];
 let rest=nodes;
 while(rest.length){
  const row=rest.filter(n=>n.needs.every(id=>placed.has(id)));
  if(!row.length)break;
  rows.push(row);
  row.forEach(n=>placed.add(n.id));
  rest=rest.filter(n=>!placed.has(n.id));
 }
 return {rows,rest};
}
const svgNS='http://www.w3.org/2000/svg';
function svg(tag,attrs={}){
 const item=document.createElementNS(svgNS,tag);
 for(const [k,v] of Object.entries(attrs))item.setAttribute(k,v);
 return item;
}
// 用卡片的实际边界布线；跨层或窄屏折行时沿右侧留白绕过中间卡片。
function wires(box,nodes,cards){
 const canvas=svg('svg',{'aria-hidden':'true'}), markerId=box.id+'-arrow';
 const marker=svg('marker',{id:markerId,markerWidth:7,markerHeight:7,refX:6,refY:3,orient:'auto'});
 marker.append(svg('path',{d:'M0 0 L6 3 L0 6Z',fill:'#247f76'}));
 canvas.append(marker);
 box.prepend(canvas);
 const draw=()=>{
  const origin=canvas.getBoundingClientRect();
  if(!origin.width)return;
  const bounds=new Map([...cards].map(([id,c])=>[id,c.getBoundingClientRect()]));
  const paths=[];
  for(const n of nodes){
   const to=bounds.get(n.id);
   n.needs.forEach((id,i)=>{
    const from=bounds.get(id);
    if(!from||from.bottom>=to.top)return;
    const x=from.left-origin.left+from.width/2, y=from.bottom-origin.top;
    const u=to.left-origin.left+to.width*(i+1)/(n.needs.length+1), v=to.top-origin.top-1;
    const lane=origin.width-7-(paths.length%5)*4;
    const d=v-y<72?`M${x} ${y} C${x} ${(y+v)/2} ${u} ${(y+v)/2} ${u} ${v}`:
     `M${x} ${y} v10 H${lane} V${v-11} H${u} V${v}`;
    paths.push(svg('path',{d,fill:'none',stroke:'#37877e','stroke-width':1.6,'marker-end':`url(#${markerId})`,'data-from':id,'data-to':n.id}));
   });
  }
  canvas.replaceChildren(marker,...paths);
 };
 const observer=new ResizeObserver(draw);
 observer.observe(box);
 cards.forEach(c=>observer.observe(c));
 box.observer=observer;
}
function diagram(box,nodes,mode,serverLayers){
 box.observer?.disconnect();
 box.replaceChildren();
 const cards=new Map(), byId=new Map(nodes.map(n=>[n.id,n]));
 const {rows,rest}=layers(nodes);
 const groups=serverLayers?serverLayers.map(row=>row.map(id=>byId.get(id))):rows;
 if(rest.length)groups.push(rest);
 groups.forEach((group,index)=>{
  const layer=el('div',null,'layer');
  for(const n of group){
   const card=el('div',null,'node'), head=el('div',null,'between');
   cards.set(n.id,card);
   card.dataset.id=n.id;
   card.dataset.state=n.state||'draft';
   const unresolved=group===rest;
   head.append(el('small',`${unresolved?'未分层':'第 '+(index+1)+' 层'} · ${n.id}`),el('span',mode==='live'?(labels[n.state]||n.state):mode==='sample'?'示意':unresolved?'待修正':'未派发','badge'));
   card.append(head,el('strong',n.text),el('div',`前置：${list(n.needs)}`,'meta'),el('div',`独占：${n.resource||'无'}`,'meta resource'));
   if(mode==='live')monitorNode(card,n);
   layer.append(card);
  }
  box.append(layer);
 });
 if(cards.size)wires(box,nodes,cards);
 return rest;
}
function paint(serverLayers){
 const sample=!config.plan;
 $('drawing').hidden=sample&&!!board.graphs.length;
 $('empty').hidden=!sample||!!board.graphs.length;
 const nodes=sample?[
  {id:'A',text:'确认页面文案',needs:[]},{id:'B',text:'整理界面素材',needs:[]},
  {id:'C',text:'合并并检查首屏',needs:['A','B'],resource:'build-output'}
 ]:draft;
 show('mapLabel',sample?'只读示意 · 非项目数据':'04　依赖图');
 show('mapTitle',sample?'示例：两项验收后再合并':serverLayers?'预览层级':'草稿层级');
 show('count',`${nodes.length} 个节点 · ${nodes.reduce((s,n)=>s+n.needs.length,0)} 条依赖`);
 const rest=diagram($('dag'),nodes,sample?'sample':'draft',serverLayers);
 show('cycle',rest.length?'存在循环依赖，请取消部分前置。受影响节点：'+list(rest.map(n=>n.id)):'');
 buttons();
}
function brief(box,plan){
 box.replaceChildren();
 for(const [title,value] of [['任务要求与批注',plan.prompt],['验收标准',plan.criteria],['排除项',list(plan.excluded)]]){
  box.append(el('h3',title),el('div',Array.isArray(value)?value.join('\n'):value||'无','copy'));
 }
}
function invalidate(message='配置已编辑，请重新预览。'){
 revision++;
 preview=null;
 $('confirmed').checked=false;
 $('previewCard').hidden=true;
 show('validity',message);
 show('issue','');
 show('scheduleError','');
 if(config?.plan)show('mapTitle','草稿层级');
 buttons();
}
function editNode(n,index){
 const details=el('details'), summary=el('summary',`${n.id} · ${n.text}`), meta=el('span');
 details.dataset.node=n.id;
 details.open=index===0;
 const update=()=>{meta.textContent=`前置：${list(n.needs)}　·　独占：${n.resource||'无'}`};
 update();
 summary.append(meta);
 details.append(summary,el('small',draft.length>1?'前置节点 · 可多选':'只有一个节点，无需前置'));
 for(const other of draft){
  if(other===n)continue;
  const label=el('label',null,'check'), input=el('input');
  input.type='checkbox';input.value=other.id;input.name='needs';
  input.oninput=()=>{
   n.needs=input.checked?[...n.needs,other.id]:n.needs.filter(id=>id!==other.id);
   update();paint();
  };
  label.append(input,el('span',`${other.id} · ${other.text}`));details.append(label);
 }
 const label=el('label','独占资源（可选）'), input=el('input');
 input.name='resource';input.placeholder='build-output';input.maxLength=48;
 input.pattern='[\\p{Script=Han}A-Za-z0-9._\\-]{1,48}';
 input.title='限中英文、数字、点、下划线和短横线，最多 48 字';
 input.oninvalid=()=>{details.open=true};
 input.oninput=()=>{
  n.resource=input.value;update();
  for(const c of $('dag').querySelectorAll('.node'))if(c.dataset.id===n.id)c.querySelector('.resource').textContent='独占：'+(n.resource||'无');
 };
 label.append(input);details.append(label);
 return details;
}
function directories(){
 const engine=$('engine').value;
 $('root').replaceChildren(...(engine==='demo'?[new Option('演示区 · 不读工程','demo')]:config.roots.map(p=>new Option(p,p))));
 show('risk',!engine?'没有可用引擎。':!$('root').value?'没有可用目录，请先配置可信工程。':risk(engine));
 $('risk').className=engine==='demo'?'':'caution';
}
function install(){
 const {plan,engines,roots}=board;
 config={plan,engines,roots};dirty=false;stale=false;
 $('stale').hidden=true;
 $('empty').hidden=!!plan;
 for(const id of ['editor','actions','scope'])$(id).hidden=!plan;
 $('drawing').hidden=false;
 show('source',plan?`${project} / ${plan.source} · ${plan.lines.length} 项已确认`:`${project} · 暂无可派发方案`);
 const hint=query.get('project')===project&&query.get('source');
 show('hint',!plan?board.reason:hint&&hint!==plan.source?`链接指定 ${hint}，当前以服务端最新方案为准。`:'每个已确认项对应一个节点。箭头从前置指向下游，同层不代表并行执行。');
 draft=plan?plan.lines.map(({id,text})=>({id,text,needs:[],resource:''})):[];
 $('nodes').replaceChildren(...draft.map(editNode));
 $('engine').replaceChildren(...engines.map(k=>new Option(k==='demo'?'demo · 本机演示':k,k)));
 if(engines.includes('demo'))$('engine').value='demo';
 $('timeout').value=300;$('delay').value=0;$('limit').value=0;
 directories();
 if(plan)brief($('brief'),plan);
 invalidate('先预览，不会启动任务。');paint();
}
$('engine').oninput=directories;
$('editor').oninput=()=>{dirty=true;invalidate()};
$('reload').onclick=()=>{if(confirm('丢弃当前草稿并载入最新配置？'))install()};
function buttons(){
 $('preview').disabled=busy||stale||!draft.length||!!$('cycle').textContent||!$('engine').value||!$('root').value;
 $('schedule').disabled=busy||!preview||!$('confirmed').checked||stale;
 $('cancelGraph').disabled=busy||!current()?.nodes.some(cancellable);
 for(const b of document.querySelectorAll('[data-ticket]'))b.disabled=busy;
 for(const id of ['load','projects','reload','graphs'])$(id).disabled=busy;
}
function payload(){
 const {source,prompt,criteria}=config.plan;
 return {project,source,prompt,criteria,engine:$('engine').value,root:$('root').value,delay:+$('delay').value,timeout:+$('timeout').value,limit:+$('limit').value,nodes:draft.map(({id,needs,resource})=>({id,needs,resource}))};
}
function renderPreview(data,result){
 const box=$('summary');
 brief(box,config.plan);
 const scope=el('ol');
 for(const row of result.layers)for(const id of row){
  const n=draft.find(n=>n.id===id);
  scope.append(el('li',`${id} · ${n.text} ｜ 前置：${list(n.needs)} ｜ 独占：${n.resource||'无'}`));
 }
 box.prepend(el('h3',`执行范围 · ${project} / ${data.source}`),scope);
 box.append(el('h3','执行参数'),el('div',`${data.engine} · ${data.root} ｜ 延迟 ${data.delay} 秒 ｜ 超时 ${data.timeout} 秒 ｜ 每节点最多返工 ${data.limit} 次`),el('h3','资源冲突'),el('div',list(result.conflicts),result.conflicts.length?'caution':''),el('h3','外发与费用'),el('div',risk(data.engine),data.engine==='demo'?'':'caution'));
 paint(result.layers);
 preview={...data,fingerprint:result.fingerprint};
 show('validity','预览已生成，尚未派发。');
 $('previewCard').hidden=false;
 $('previewCard').focus({preventScroll:true});$('previewCard').scrollIntoView();
}
$('editor').onsubmit=async event=>{
 event.preventDefault();
 if($('preview').disabled)return;
 busy=true;dirty=true;invalidate('正在核对依赖与资源…');
 const token=revision, data=payload();
 try{
  const result=await api('graphPreview',data);
  if(token===revision)renderPreview(data,result);
 }catch(e){if(token===revision){show('issue',e.message);show('validity','预览未通过。')}}
 finally{busy=false;buttons()}
};
$('confirmed').onchange=buttons;
$('schedule').onclick=async()=>{
 if($('schedule').disabled)return;
 const data=preview;
 busy=true;$('controls').disabled=true;buttons();
 try{
  const {id}=await api('graphSchedule',{...data,confirmed:true,allowReview:true,allowRework:data.limit>0});
  selected=id;dirty=false;config=null;invalidate('已创建计划。再次派发需重新预览。');
  // Acknowledge the plan even when the stream reconnects after the write.
  await refresh();
  show('notice','已授权 · '+id);$('monitor').scrollIntoView();
 }catch(e){invalidate('授权未完成，请检查计划并重新预览。');show('issue',e.message);$('issue').scrollIntoView({block:'center'})}
 finally{busy=false;$('controls').disabled=false;buttons()}
};

function monitorNode(card,n){
 card.append(el('div',`原因：${n.note||'暂无说明'}`,'copy'),el('div',`返工上限 ${n.limit} 次${n.due?' · 到期 '+time(n.due):''}`,'meta'));
 const links=el('div',null,'links');
 n.jobs.forEach((id,i)=>{
  const a=el('a',`执行记录 ${i+1}`);a.href='/tasks#'+encodeURIComponent(id);links.append(a);
 });
 if(n.review){
  const url=URL.parse(n.review,location.href);
  if(url?.origin===location.origin&&url.protocol===location.protocol){
   const a=el('a','去验收 →');a.href=url.href;links.append(a);
  }
 }
 if(cancellable(n)){
  const b=el('button','撤销节点','danger');b.dataset.ticket=n.ticket;
  b.onclick=()=>cancel(n);links.append(b);
 }
 card.append(links);
}
const current=()=>board?.graphs.find(g=>g.id===selected);
function monitor(){
 const {graphs,locks,stats}=board;
 show('stats',`${stats.armed?'唤醒器已就绪':'暂无定时唤醒'} · 已唤醒 ${stats.wakeups} 次`);
 show('locks','当前独占：'+list(locks.map(l=>`${l.resource}（${l.project} / ${l.item}）`)));
 if(!current())selected=graphs[0]?.id||'';
 $('picker').hidden=!graphs.length;
 $('graphs').replaceChildren(...graphs.map(g=>new Option(`${time(g.created)} · ${g.project} / ${g.source} · ${g.engine} · ${g.id}`,g.id)));
 $('graphs').value=selected;
 const graph=current();
 show('progress',graph?`${graph.id} · ${graph.engine} · 已通过 ${graph.nodes.filter(n=>n.state==='done').length} / ${graph.nodes.length} 个节点`:'当前项目暂无执行计划。授权后在这里查看节点与验收进度。');
 diagram($('liveDag'),graph?.nodes||[],'live');buttons();
}
$('graphs').onchange=()=>{selected=$('graphs').value;show('notice','');show('monitorError','');monitor()};
async function cancel(node){
 if(busy||!confirm(`确认撤销${node?'节点 '+node.id:'整图 '+selected+' 中所有可撤销节点'}？已产生的修改和费用不会回滚。`))return;
 busy=true;buttons();show('monitorError','');
 try{
  if(node)await api('cancel',{id:node.ticket});
  else await api('graphCancel',{id:selected,confirmed:true});
  show('notice','撤销请求已提交。');
 }catch(e){show('monitorError',e.message)}
 finally{busy=false;buttons()}
}
$('cancelGraph').onclick=()=>cancel();

// 合并请求期间的事件。仅替换监视区，方案变动时保留已经编辑的控件。
async function refresh(){
 if(loading){pending=true;return}
 loading=true;
 const token=epoch;
 try{
  const data=await api('graphBoard',{project});
  if(token!==epoch)return;
  board=data;show('boardError','');
  const choices=$('projects');
  choices.replaceChildren(new Option('手填项目 ID',''),...data.projects.map(p=>new Option(p,p)));
  choices.value=data.projects.includes(project)?project:'';
  const {plan,engines,roots}=data;
  if(!config||JSON.stringify(config)!==JSON.stringify({plan,engines,roots})){
   if(!dirty)install();
   else if(!stale){stale=true;$('stale').hidden=false;invalidate('配置已更新，请先载入最新方案。')}
  }
  monitor();
 }catch(e){if(token===epoch)show('boardError','读取项目失败，请重新打开项目。'+e.message)}
 finally{loading=false;if(pending){pending=false;refresh()}}
}
function openProject(id){
 if(id!==project&&dirty&&!confirm('切换项目将丢弃当前草稿，继续？')){
  $('project').value=project;$('projects').value=board.projects.includes(project)?project:'';return;
 }
 if(id!==project){
  epoch++;project=id;selected='';config=null;board=null;dirty=false;stale=false;
  invalidate();
  for(const key of ['editor','drawing','scope','empty','stale','picker'])$(key).hidden=true;
  for(const key of ['hint','stats','locks','notice','progress','monitorError','boardError'])show(key,'');
  diagram($('liveDag'),[],'live');show('source','正在读取项目…');
  history.replaceState(null,'','/graph?project='+encodeURIComponent(id));
 }
 context(project);$('project').value=project;
 $('archive').href='/?project='+encodeURIComponent(project);
 refresh();
}
$('switcher').onsubmit=e=>{e.preventDefault();if(!busy)openProject($('project').value)};
$('projects').onchange=()=>{
 if($('projects').value)openProject($('projects').value);
 else{$('project').value='';$('project').focus()}
};
openProject(project);
const stream=new EventSource('/events');
stream.onmessage=()=>{show('status','实时同步');refresh()};
stream.onerror=()=>show('status','同步中断 · 等待重连');
