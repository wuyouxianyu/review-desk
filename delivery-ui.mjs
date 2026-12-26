const $=id=>document.getElementById(id);
export function controls(project,call){
 const box=document.createElement('details');box.id='deliveryPane';box.innerHTML=`<summary>自动交付 · 预约与有限返工</summary><p>与上方单次派工二选一。沿用当前执行器、目录和超时。正常退出后自动建待审轮次，保留票须附证据；只有人工提交修改或否决后才会按预算自动重派。</p><label>延迟秒数（0–86400）<input id="delay" type="number" min="0" max="86400" value="0"></label><label>最多自动返工<select id="limit"><option value="0">不返工</option><option value="1">1 次</option><option value="2">2 次</option></select></label><button id="schedule">核对交付授权</button><p role="status" id="scheduleStatus"></p>`;
 const graph=document.createElement('a');graph.href='/graph?project='+project;graph.textContent='分节点编排 · 配置依赖与资源 →';graph.className='launch';$('launch').append(box,graph);
 $('schedule').onclick=async()=>{
  const source=location.hash.slice(1).split('/')[1],limit=Number($('limit').value),delay=Number($('delay').value),engine=$('engine').value,root=$('root').value,timeout=Number($('timeout').value);
  try{const {prompt,criteria}=await call('scope',{source});
   if(!confirm(`${project} · ${source} · ${engine} / ${root}\n${prompt}\n${criteria}\n${delay} 秒后启动，每次限时 ${timeout} 秒。授权首次执行及最多 ${limit} 次自动返工。每次正常退出后自动创建本机接入方可见的验收方案。${limit?'提交修改或否决时会自动发送返工要求及批注。':''}\n${engine==='demo'?'本机演示，不实际改工程。':'外部执行器可能外发工程内容、批注并计费。'}\n确认授权？`))return;
   await call('schedule',{source,limit,delay,engine,root,timeout,prompt,criteria,confirmed:true,allowReview:true,allowRework:limit>0});location.href='/tasks?project='+project;
  }catch(e){$('scheduleStatus').textContent=e.message}
 };
}
export function queue(request){
 const div=document.createElement('article');div.id='deliveryPane';div.innerHTML='<small>DELIVERY / 3.3.0-beta.1</small><h2>交付队列</h2><p>活动工单与最近 50 条记录 · 按状态变化刷新</p><div id="tickets"></div><a href="/projects">从已提交方案创建排程 →</a>';
 document.querySelector('main .studio').before(div);
 const states={waiting:'等待前置验收',blocked:'上游未通过',queued:'排队中',running:'执行中',review:'等待证据与人工验收',done:'已逐项验收',manual:'需要人工处理',halted:'已暂停',cancelled:'已撤销'};
 let prev='';async function update(){try{
  const p=new URLSearchParams(location.search).get('project'),{tickets}=await request('tickets',{project:p,recent:true});const key=JSON.stringify(tickets);if(key===prev)return;prev=key;
  const box=$('tickets');box.replaceChildren();for(const t of tickets.filter(x=>!p||x.project===p)){
   const line=document.createElement('p');line.textContent=`${t.project} · ${t.item?t.item+' · ':''}${t.engine} · ${states[t.state]} · 返工 ${Math.max(0,t.jobs.length-1)}/${t.limit} ${t.state==='queued'?' · 最早 '+new Date(t.due).toLocaleString():''} ${t.note} `;
   if(t.jobs.length){const a=document.createElement('a');a.href='/tasks#'+t.jobs.at(-1);a.textContent='执行记录　';a.onclick=e=>{e.preventDefault();location.href=a.href;location.reload()};line.append(a)}
   if(t.review){const a=document.createElement('a');a.href='/#'+t.project+'/job-'+t.jobs.at(-1);a.textContent='查看验收 →';line.append(a)}
   if(['waiting','queued','running','review'].includes(t.state)){const btn=document.createElement('button');btn.textContent='撤销授权';btn.onclick=async()=>{if(confirm('停止后续调度并尝试终止当前进程？')){await request('cancel',{id:t.id});await update()}};line.append(btn)}box.append(line)
  }if(!box.children.length)box.textContent='暂无交付计划。普通单次任务仍可在下方派发。';
 }catch(e){$('tickets').textContent=e.message;prev=''}}const stream=new EventSource('/events');stream.onmessage=update;stream.onerror=()=>{if(!prev)$('tickets').textContent='正在重新连接队列…'};window.addEventListener('pagehide',()=>stream.close(),{once:true});
}
