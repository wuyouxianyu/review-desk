import {intentPanel} from './intent-ui.mjs';
import {knowledgePicker} from './knowledge-picker.mjs';
export async function studio({$,api,esc,main}){
  const [,project='work',source]=location.hash.split('/');
  const call=(action,data)=>api('/api/ai/'+action,data);
  const [state,rows]=await Promise.all([call('state',{project}),api('/api/rounds')]);
  const rounds=rows.filter(x=>x.project===project),submitted=rounds.filter(x=>x.submitted);
  const projects=new Set([project,...state.projects,...rows.map(x=>x.project)]);
  let revision=1;
  while(rounds.some(x=>x.revision==='r'+revision))revision++;
  main.innerHTML=`<div class="heading"><div><small>STUDIO　/　02</small><h1>AI 工作区</h1></div><a href="/">不用模型？手工审核 →</a></div>
  <div class="studio"><article class="rail">
    <small>01　项目空间</small><div class="pair"><select id="project" aria-label="项目">${[...projects].map(p=>`<option>${esc(p)}</option>`).join('')}</select><button id="add">新建</button></div>
    <label>项目指令<textarea id="rules" rows="5" placeholder="目标、已定原则、不要改动的部分…">${esc(state.rules)}</textarea></label>
    <button id="saveRules">保存指令</button> <span id="saved"></span>
    <hr><small>02　本次材料</small><p class="muted">只读入当前页面，勾选后随消息发送。刷新即清空。</p>
    <input id="upload" type="file" multiple accept=".txt,.md,.json" hidden><button id="pick">＋ TXT / MD / JSON</button><div id="materials"></div><button id="archive">归档勾选材料</button><button id="loadDocs">载入项目资料</button><p><a href="/projects#${esc(project)}">项目中心 →</a></p>
    <hr><small>03　审核轮次</small>${rounds.map(r=>`<a class="row" href="#${project}/${r.revision}">${r.revision}　${esc(r.title)}<span>${r.submitted?'已提交':'草稿'} · ${r.selected}/${r.total}</span></a>`).join('')||'<p class="muted">生成全案并确认后，在这里继续审核。</p>'}
  </article><section><article class="canvas">
    <div class="pair"><select aria-label="当前模型" id="models"></select><button id="config">模型设置</button><button id="test">连接测试</button></div>
    <div class="muted" id="target"></div>
    <p class="muted"><span id="balance"></span>　<a target="_blank" rel="noopener" href="/insights?project=${esc(project)}">预算与单价 ↗</a></p>
    <div id="history"></div>
    <div id="ia" role="region" aria-label="意图对齐"></div>
    <div class="pair"><select id="mode" aria-label="任务"><option value="chat">讨论方案</option><option value="generate">生成全案与分批审核</option><option value="revise" ${submitted.length?'':'disabled'}>按已提交反馈修订</option></select><label id="origin">继承自<select id="from">${submitted.map(r=>`<option>${r.revision}</option>`).join('')}</select></label><label id="revision">新轮次<input id="rev" value="r${revision}"></label></div>
    <textarea id="prompt" rows="4" placeholder="描述你希望讨论的方案，或切换为生成全案…"></textarea>
    <details id="kbPicker"></details>
    <label><input id="past" type="checkbox"> 附带本项目全部历史问答（<b id="count"></b> 组，可能含旧材料）</label>
    <p id="manifest" class="alt"></p><div class="tools"><button class="primary" id="run">确认并发送 ↗</button><button id="stop" hidden>■ 停止</button><span id="info" role="status"></span></div>
    <pre id="stream" hidden></pre><div id="preview" hidden><h2 id="title"></h2><p id="lead"></p><button class="primary" id="create">确认创建并进入审核 →</button><button id="discard">放弃预览</button></div>
  </article></section></div>
  <dialog aria-label="供应商与模型"><div class="heading"><h2>供应商与模型</h2><button id="close">关闭</button></div>
  <fieldset id="settings"><small>01　供应商 · 同一配置下共享密钥</small>
  <select id="supplier" aria-label="供应商"></select>
  <div class="pair"><label>供应商昵称<input id="vendor" placeholder="如 北辰"></label><label>基础地址<input id="base" placeholder="https://example.com/v1"></label></div>
  <label>API 密钥<input type="password" id="key" autocomplete="off" placeholder="仅保存在内存，重启后重新填写"></label>
  <label><input type="checkbox" id="clear"> 清除已存密钥</label>
  <div class="tools"><button class="primary" id="fetchModels">保存并获取模型</button><button id="store">仅保存</button><button id="drop">删除供应商</button></div>
  <p class="muted" id="account"></p><hr><small>02　配置模型</small>
  <select id="edit" aria-label="编辑配置"></select>
  <label>搜索模型<input id="query" type="search" placeholder="按模型 ID 筛选"></label>
  <select id="catalog" aria-label="服务商模型"></select>
  <div class="pair"><label>模型 ID<input id="model" placeholder="从列表选择或手动填真实 ID"></label><label>显示名称（可选）<input id="nickname" placeholder="如 北辰 DS"></label></div>
  <div class="pair"><select id="protocol" aria-label="协议"><option value="chat">Chat Completions</option><option value="responses">Responses API</option></select><button id="probe">自动检测协议</button></div>
  <p class="muted" id="diagnosis"></p><div class="tools"><button class="primary" id="save">保存并切换</button><button id="remove">删除模型</button></div></fieldset><p class="warn" role="status" id="issue"></p></dialog>`;
  const value=s=>$(s).value,put=(s,t)=>$(s).textContent=t;
  const info=t=>put('#info',t),dialog=$('dialog');
  const picker=knowledgePicker({root:$('#kbPicker'),project,api,changed:manifest});
  const alignment=intentPanel({root:$('#ia'),state,project,call,esc,changed:manifest,history});
  const files=[];
  const chosen=()=>files.filter((_,i)=>$('#f'+i)?.checked);
  const model=()=>state.profiles.find(x=>x.id===value('#models'));
  const editing=()=>state.profiles.find(x=>x.id===value('#edit'));
  const label=m=>`${m.name} · ${m.model} / ${m.protocol} · ${m.hasKey?'内存密钥':'无密钥'}\n${m.endpoint}`;
  const metrics=t=>`${t.ms} ms · ${t.usage?`输入 ${t.usage.input??'—'} / 输出 ${t.usage.output??'—'} / 总计 ${t.usage.total??'—'} tokens`:'未返回用量'} · ${t.cny==null?'未计价':'估算 ¥'+Number(t.cny).toLocaleString('zh-CN',{maximumFractionDigits:8})}`;
  const balance=b=>put('#balance', '已知 '+b.used.toLocaleString()+' Token · '+(b.cap==null?'不限累计用量':b.unknown?'待核账，暂停发送':'可用 '+b.remaining.toLocaleString())+(b.maxOutput==null?'':' · 单次输出 ≤ '+b.maxOutput)+(b.unknown?' · '+b.unknown+' 笔用量未知':''));
  balance(state.budget);
  async function updateBalance(){
    try{balance(await api('/internal/insights',{action:'balance',project}))}catch{if($('#balance'))put('#balance','用量暂不可用')}
  }
  window.addEventListener('focus',updateBalance);
  function answer(t){
    const used=t.usedIntents?.length?'<details class="ia-record"><summary>当时引用的意图 · '+t.usedIntents.length+' 条</summary><ul>'+t.usedIntents.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'';
    if(t.mode==='chat')return used+'<p>'+esc(t.text)+'</p>';
    let title='';
    try{const d=JSON.parse(t.text);title='<h3>'+esc(d.title)+'</h3><p>'+esc(d.lead)+'</p>'}catch{}
    return used+title+'<details><summary>查看方案 JSON</summary><pre>'+esc(t.text)+'</pre></details>';
  }
  function history(){
    put('#count',state.history.length);
    $('#history').innerHTML=state.history.map(t=>`<div class="turn"><p>${esc(t.prompt)}</p><small>${esc(t.model)}</small> <span>${new Date(t.time).toLocaleString()} · ${t.demo?'本地示例 · 无模型调用':esc(metrics(t))}</span>${t.reference?`<div class="kb-hint">引用 ${esc(t.reference.count)} 段 · ${esc(t.reference.sources.map(d=>d.name+' / '+d.version).join('、'))} · 减少 ${esc(t.reference.avoidedBytes)} B</div>`:''}${answer(t)}</div>`).join('')||'<div class="welcome"><small>从一个问题开始</small><h2>先讨论，再把分歧拆成可审核的选择。</h2>设置模型 → 选材料 → 生成全案 → 人工提交 → 按反馈修订</div>';
    $('#history').scrollTop=$('#history').scrollHeight;
  }
  function manifest(){
    const m=model(),mode=value('#mode');
    $('#origin').hidden=mode!=='revise';$('#revision').hidden=mode==='chat';
    put('#target',m?label(m):'还没有模型。打开「模型设置」添加，或返回审核档案试用中文示例。');
    put('#manifest',`将发送：项目 ${project}、项目指令、本次问题、${$('#past').checked?'全部历史问答':'不含历史'}、${chosen().map(x=>x.name).join(' / ')||'无附件'}`+picker.label()+(mode==='revise'?`、${value('#from')} 全案与已提交意见（含批注）`:'')+(mode!=='chat'?`。新轮次：${value('#rev')}`:'')+alignment.label());
  }
  function options(active){
    const html=state.profiles.map(m=>`<option value="${m.id}">${esc(m.provider)} / ${esc(m.name)} · ${esc(m.model)}</option>`).join('');
    $('#models').innerHTML=html||'<option>尚未配置</option>';
    $('#edit').innerHTML='<option value="">＋ 添加新模型</option>'+html;
    active ||= sessionStorage.getItem('desk-model');
    if(state.profiles.some(x=>x.id===active))$('#models').value=active;
    if(model())sessionStorage.setItem('desk-model',model().id);
    manifest();
  }
  const supplier=()=>state.suppliers.find(x=>x.id===value('#supplier'));
  const ref=p=>({supplier:p?.id,providerStamp:p?.stamp});
  const select=(id,items,placeholder,active)=>{
    const el=$(id);el.replaceChildren(new Option(placeholder,''));
    for(const [v,t] of items)el.add(new Option(t,v));
    el.value=active||'';if(el.selectedIndex<0)el.selectedIndex=0;
  };
  let ids=[],dirty=false;
  function filter(){
    const q=value('#query').toLowerCase(), matches=ids.filter(x=>x.toLowerCase().includes(q));
    select('#catalog',matches.map(x=>[x,x]),ids.length?'选择模型 · '+matches.length+' 个匹配':'获取列表或手填 ID',value('#model'));
  }
  function populate(){
    const m=editing();$('#nickname').value=m?.name||'';$('#model').value=m?.model||'';$('#protocol').value=m?.protocol||'chat';
    $('#remove').hidden=!m;put('#diagnosis','');$('#query').value='';filter();
  }
  function showSupplier(id,active){
    select('#supplier',state.suppliers.map(p=>[p.id,p.name+' · '+p.base]),'＋ 新供应商',id);
    const p=supplier();dirty=false;ids=[];
    $('#base').value=p?.base||'';$('#vendor').value=p?.name||'';$('#key').value='';$('#clear').checked=false;$('#drop').hidden=!p;
    put('#account',p?.hasKey?'密钥已载入 · 添加其他模型不必重填':'支持无密钥服务 · 获取列表只请求 /models，不发起推理');
    select('#edit',state.profiles.filter(m=>m.supplier===p?.id).map(m=>[m.id,m.name+' · '+m.model]),'＋ 添加新模型',active);
    populate();put('#issue','');
  }
  $('#config').onclick=()=>{showSupplier(model()?.supplier||state.suppliers[0]?.id,model()?.id);dialog.showModal()};
  $('#supplier').onchange=()=>showSupplier(value('#supplier'));
  $('#edit').onchange=populate;
  $('#query').oninput=filter;
  $('#catalog').onchange=()=>{if(value('#catalog')){$('#model').value=value('#catalog');put('#diagnosis','')}};
  $('#model').oninput=()=>{put('#diagnosis','');filter()};
  for(const s of ['#vendor','#base','#key','#clear'])$(s).oninput=()=>{
    dirty=true;if(s==='#base'){$('#key').value='';ids=[];filter();put('#account','地址已编辑，旧密钥不会带到新地址。请最后输入密钥。')}
  };
  $('#models').onchange=()=>{sessionStorage.setItem('desk-model',value('#models'));manifest()};
  dialog.onclose=()=>{$('#key').value=''};
  $('#close').onclick=()=>dialog.close();dialog.oncancel=e=>{if($('#settings').disabled)e.preventDefault()};
  async function refresh(active){const data=await call('state',{project});state.profiles=data.profiles;state.suppliers=data.suppliers;options(active)}
  async function configure(action){
    const old=editing(),p=supplier(),mid=value('#model').trim(),vendor=ref(p);
    $('#settings').disabled=$('#close').disabled=true;put('#issue','');
    try{
      if(action==='store'||action==='fetchModels'){
        const base=value('#base').trim();if(!base)throw Error('请先填写基础地址');
        if(p&&p.base!==base&&!confirm('修改地址会影响该供应商的所有模型，旧密钥不会沿用。继续？'))return;
        const remembered={mid,name:value('#nickname'),protocol:value('#protocol')};
        const pending=call('provider',{...vendor,name:value('#vendor').trim(),base,key:value('#key'),clear:$('#clear').checked});$('#key').value='';
        const result=await pending;await refresh();showSupplier(result.id,old?.id);
        $('#model').value=remembered.mid;$('#nickname').value=remembered.name;$('#protocol').value=remembered.protocol;
        if(action==='store')return put('#issue','供应商已保存');
        put('#issue','供应商已保存，正在获取模型…');
        ids=(await call('models',ref(supplier()))).ids;filter();return put('#issue',ids.length?'获取到 '+ids.length+' 个模型，请从列表选择':'列表为空，可手填模型 ID');
      }
      if(!p||dirty)throw Error('请先保存供应商信息');
      if(action==='drop'||action==='delete'){
        if(!confirm(action==='drop'?'删除当前供应商？':'删除此模型配置？不会清除供应商密钥。'))return;
        await call(action,{...vendor,...(action==='delete'?{id:old.id,stamp:old.stamp}:{})});await refresh();showSupplier(action==='drop'?'':p.id);return;
      }
      if(!mid)throw Error('请选择或填写模型 ID');
      if(ids.length&&!ids.includes(mid)&&!confirm('该 ID 不在返回列表中。确定使用手填 ID？'))return;
      if(action==='probe'){
        if(!confirm(p.base+' · '+mid+'\n最多 2 次可能计费的推理请求，分别测试 Chat 和 Responses，最多 1 次请求，仅发送「只回复 OK」。继续？'))return;
        put('#diagnosis','正在检测…');const {results}=await call('probe',{...vendor,model:mid,project,confirmed:true});updateBalance();
        const ok=results.filter(r=>r.ok);if(ok.length===1)$('#protocol').value=ok[0].protocol;
        return put('#diagnosis',results.map(r=>r.protocol+'：'+(r.ok?'通过':r.error)).join(' ｜ ')+(ok.length?'。已选可用协议，保存后生效。':'。未确认可用协议，保留原选择。'));
      }
      const result=await call('save',{...vendor,id:old?.id,stamp:old?.stamp,name:value('#nickname').trim(),model:mid,protocol:value('#protocol')});
      await refresh(result.id);dialog.close();info('模型已保存并切换');
    }catch(e){put('#issue',e.message);if(action==='probe')put('#diagnosis','检测中止')}
    finally{$('#settings').disabled=$('#close').disabled=false}
  }
  for(const action of ['store','fetchModels','save','probe','remove','drop'])$('#'+action).onclick=()=>configure(action==='remove'?'delete':action);
  $('#project').onchange=()=>location.hash='!ai/'+value('#project');
  $('#add').onclick=()=>{
    const p=prompt('新项目 ID（英文或数字开头，可含 - 和 _）');
    if(p&&/^[a-z0-9][\w-]{0,63}$/i.test(p))location.hash='!ai/'+p;
    else if(p)alert('请输入 1–64 位有效编号');
  };
  $('#rules').oninput=()=>put('#saved','尚未保存');
  $('#saveRules').onclick=async()=>{
    const rules=value('#rules');
    try{const r=await call('rules',{project,rules,version:state.version});state.version=r.version;state.rules=rules;put('#saved',rules===value('#rules')?'✓ 已保存':'尚未保存')}
    catch(e){put('#saved',e.message)}
  };
  const docsCall=(action,data={})=>api('/internal/tasks',{action,project,...data});
  $('#archive').onclick=async()=>{if(!chosen().length)return info('请先勾选材料');if(!confirm('将勾选材料明文保存到本机项目库，继续？'))return;try{await docsCall('archive',{files:chosen(),confirmed:true});info('材料已归档')}catch(e){info(e.message)}};
  $('#loadDocs').onclick=async()=>{try{const r=await docsCall('materials');let n=0;for(const f of r.files){if(files.length>=20||files.some(x=>x.name===f.name&&x.text===f.text))continue;const i=files.push(f)-1;n++;$('#materials').insertAdjacentHTML('beforeend','<label><input type="checkbox" id="f'+i+'"> '+esc(f.name)+' · 已归档</label><details><summary>预览</summary><pre>'+esc(f.text)+'</pre></details>')}info('载入 '+n+' 份，按需勾选，最多 20 份。');manifest()}catch(e){info(e.message)}};
  $('#pick').onclick=()=>$('#upload').click();
  $('#upload').onchange=async e=>{
    for(const file of e.target.files){
      if(!/\.(md|txt|json)$/i.test(file.name)||file.size>500000||files.length>=20){alert('仅支持 20 个以内、单个不超过 500 KB 的文本材料');continue}
      try{
        const text=await file.text();if(!text.trim())throw Error();
        if(/\.json$/i.test(file.name))JSON.parse(text);
        const i=files.push({name:file.name,text})-1;
        $('#materials').insertAdjacentHTML('beforeend',`<label><input type="checkbox" id="f${i}" checked> ${esc(file.name)} · ${text.length} 字</label><details><summary>预览</summary><pre>${esc(text)}</pre></details>`);
      }catch{alert('材料为空、不可读或 JSON 格式错误')}
    }
    e.target.value='';manifest();
  };
  if(source&&submitted.some(x=>x.revision===source)){
    $('#mode').value='revise';$('#from').value=source;$('#prompt').value='请按已提交意见修订，保持未涉及的条目不变，列清需要复审的取舍。';
  }
  main.addEventListener('input',manifest);history();alignment.draw();options();
  let controller,candidate;
  let paused=[];
  function busy(active){
    if(active){
      paused=Array.from(main.querySelectorAll('button:not(#stop):enabled,input:enabled,select:enabled,textarea:enabled'));
      for(const el of paused)el.disabled=true;
    }else{for(const el of paused)el.disabled=false;paused=[]}
    $('#stop').hidden=!active;
  }
  $('#stop').onclick=()=>controller?.abort();
  $('#discard').onclick=()=>{candidate=null;$('#preview').hidden=$('#stream').hidden=true;info('预览已放弃，历史仍保留')};
  $('#create').onclick=async()=>{
    try{location.href=(await api('/api/rounds',candidate)).url}catch(e){info(e.message)}
  };
  async function run(mode){
    const m=model(),test=mode==='test';
    if(!m)return $('#config').click();
    if(!test&&state.rules!==value('#rules'))return info('请先保存项目指令');
    if(!test&&!value('#prompt').trim())return info('请先写下本次要求');
    let knowledge,intent;
    if(!test){try{intent=alignment.request();knowledge=picker.value()}catch(e){return info(e.message)}}
    if(candidate&&!confirm('新请求会关闭当前预览，继续？'))return;
    if(!confirm(label(m)+'\n\n'+(test?'仅发送「只回复 OK」，可能产生费用。':$('#manifest').textContent)+'\n确认发送？'))return;
    const request={id:m.id,stamp:m.stamp,supplier:m.supplier,providerStamp:m.providerStamp,confirmed:test,mode,project,...(test?{}:{...intent,knowledge,version:state.version,files:chosen(),history:$('#past').checked?state.history.length:0,prompt:value('#prompt'),revision:value('#rev'),from:value('#from')})};
    controller=new AbortController();busy(true);candidate=null;$('#preview').hidden=true;
    const output=$('#stream');output.hidden=test||!!intent?.align;output.textContent='';info('连接中…');
    try{
      const response=await fetch('/api/ai/run',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify(request),signal:controller.signal});
      if(!response.ok){const {error}=await response.json();if(knowledge&&response.status===409&&error.includes('预览'))picker.invalidate();throw Error(error)}
      let buffer='',final;
      for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
        const lines=(buffer+chunk).split('\n');buffer=lines.pop();
        for(const line of lines){
          const event=JSON.parse(line);
          if(event.error)throw Error(event.error);
          if(event.started)info(intent?.align?'正在生成回答与意图复述…':'等待模型响应…');
          if(event.delta){output.append(event.delta);output.scrollTop=output.scrollHeight;info('正在接收…')}
          if(event.done)final=event;
        }
      }
      controller.signal.throwIfAborted();
      if(!final)throw Error('连接中断，请重试');
      info((test?'连接正常 · ':'已完成 · ')+metrics(final));
      if(!test){
        if(knowledge)picker.clear();
        const {alignment:alignmentData,document:doc,...turn}=final;
        state.history.push({prompt:request.prompt,text:output.textContent,model:m.model,mode,time:Date.now(),...turn});
        history();alignment.receive(final);$('#prompt').value='';
        if(intent.align)$('#history').scrollIntoView({block:'center'});
        if(final.document){
          const d=final.document;
          candidate={document:d,carry:mode==='revise'?request.from:undefined};
          put('#title',d.title);put('#lead',`${d.project} / ${d.revision} · ${d.batches.length} 批 · ${d.batches.flatMap(b=>b.items).length} 项${candidate.carry?' · 将继承 '+candidate.carry+' 的未变意见':' · 全部待审'}\n${d.lead}`);
          output.textContent=JSON.stringify(d,null,2);output.scrollTop=0;output.hidden=!!intent.align;$('#preview').hidden=false;
        }else output.hidden=true;
      }
    }catch(e){info(controller.signal.aborted?'已停止，未创建审核轮次':e.message);if(controller.signal.aborted)output.hidden=true}
    finally{controller=null;busy(false);updateBalance()}
  }
  $('#test').onclick=()=>run('test');$('#run').onclick=()=>run(value('#mode'));
}
