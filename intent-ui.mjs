const kinds={explicit:'明确表达',inferred:'模型推测',question:'待确认'};
const labels={pending:'未判断',confirmed:'已确认',corrected:'已纠正',deferred:'再议',rejected:'已否决'};
const usable=i=>i.status==='confirmed'||i.status==='corrected';
const effective=i=>i.status==='corrected'?i.correction:i.text;
export function intentPanel({root,state,project,call,esc,changed,history}){
  const demo=project==='intent-demo';
  const selected=new Set();
  let current=state.history.at(-1)?.turnId,saving=false;
  const $=s=>root.querySelector(s);
  const items=()=>state.alignment.items;
  const choices=()=>items().filter(i=>selected.has(i.id)&&usable(i));
  const btn=(act,title,cls='')=>`<button type="button" class="${cls}" data-act="${act}">${title}</button>`;
  root.innerHTML=`<div class="ia-line"><label><input id="align" type="checkbox" checked> 同时复述我的意图</label>
    ${demo?'<span>独立示例 · 本地保存</span>':'<a id="iaTry" href="/#!ai/intent-demo" target="_blank" rel="noopener">体验意图对齐 ↗</a>'}</div>
    <div id="iaReview"></div><div id="iaStatus" role="status"></div>
    <details id="iaLibrary"><summary></summary><div id="iaOptions"></div></details>
    <div id="iaPreview" hidden></div>`;
  const say=t=>$('#iaStatus').textContent=t;
  function preview(){
    const chosen=choices(),box=$('#iaPreview');box.hidden=!chosen.length;
    box.innerHTML=chosen.length?`<div class="ia-line"><strong>下一次将带上 · ${chosen.length} 条</strong>${btn('clear','取消选用')}</div>
      <ul>${chosen.map(i=>`<li>${esc(effective(i))}</li>`).join('')}</ul>
      <div class="ia-line"><span>确认发送前不会外发，也不会授权执行。</span>${current?btn('reuse','填回这轮提问','ia-edit'):''}</div>`:'';
    $('#iaLibrary summary').textContent=`项目内可复用的理解 · ${items().filter(usable).length} 条（已选 ${chosen.length}）`;
    changed();
  }
  function option(i){
    return `<label class="ia-option"><input type="checkbox" data-use="${esc(i.id)}" ${selected.has(i.id)?'checked':''}>${esc(effective(i))}</label>`;
  }
  function card(i){
    const question=i.kind==='question',fixed=i.status==='corrected';
    return `<div class="ia-card" data-item="${esc(i.id)}" data-kind="${i.kind}">
      <div class="ia-line"><b>${kinds[i.kind]}</b><span>${fixed&&question?'已回答':labels[i.status]}</span></div>
      <p class="${fixed||i.status==='rejected'?'ia-original':''}">${esc(i.text)}</p>
      ${fixed?`<p class="ia-fixed">你的表述：${esc(i.correction)}</p>`:''}
      <div class="ia-actions">
       ${usable(i)?btn('use',selected.has(i.id)?'取消选用':'下次选用','ia-use'):!question?btn('confirmed','理解正确'):''}
       ${btn('edit',fixed?'修改表述':question?'写下答案':'纠正','ia-edit')}
       ${!usable(i)&&i.status!=='rejected'?btn('rejected',question?'不相关':'理解错了'):''}
       ${!usable(i)&&i.status!=='deferred'?btn('deferred','再议'):''}
       ${i.status!=='pending'?btn('pending','撤回判断'):''}
      </div>
      <div class="ia-form" hidden><label>${question?'我的回答':'我的真实想法'}<textarea rows="2" maxlength="500" placeholder="${demo?'例如：高级是克制、清晰，优先保留信息密度。':'用自己的话写下目标、优先级或不能接受的做法…'}">${esc(i.correction)}</textarea></label>
      <div class="ia-actions">${btn('apply','保存并选用','primary')}${btn('save','只保存')}${btn('cancel','取消')}</div></div>
    </div>`;
  }
  function draw(){
    const turn=state.history.find(t=>t.turnId===current),group=items().filter(i=>i.turnId===current);
    const eligible=items().filter(usable).reverse();
    const known=new Set(items().map(i=>i.turnId));
    const turns=state.history.filter(t=>known.has(t.turnId)||t.intentNotice).reverse();
    const prev=current!==state.history.at(-1)?.turnId;
    const demoStart=demo&&!state.history.some(t=>t.demo);
    $('#iaReview').innerHTML=`${demoStart?`<p>试着纠正“高级就是加动效”的猜测，再预览下一次会发送的文字。示例只写入本地示例项目，调用模型次数为 0。</p>${btn('demo','载入离线示例','primary')}`:''}
      ${turns.length?`<div class="ia-line ia-heading"><strong>${turns.includes(turn)?(prev?'历史理解':'我理解你想要的是…'):'之前的理解'}</strong>
        <select id="iaTurn" aria-label="回看各轮理解" ${turns.length===1&&turns.includes(turn)?'hidden':''}>${!turns.includes(turn)?'<option value="">回看理解</option>':''}${turns.map((t,n)=>`<option value="${esc(t.turnId)}" ${current===t.turnId?'selected':''}>${turns.length-n} · ${esc(t.prompt.slice(0,25))}</option>`).join('')}</select></div>`:''}
      ${prev&&turn?`<details><summary>对照当时的要求和回答</summary><p>${esc(turn.prompt)}</p><pre>${esc(turn.text)}</pre></details>`:''}
      ${turn?.demo?'<p class="ia-help">试试纠正第二条：高级是克制、层次清楚，不要降低信息密度。</p>':''}
      ${turn?.intentNotice?`<p class="ia-help">${esc(turn.intentNotice)}</p>`:''}
      ${group.length?`<div class="ia-list">${group.map(card).join('')}</div>`:''}
      ${!demoStart?`<p class="ia-help">${group.length?'来源由模型标注，可能判断有误。可跳过，不影响方案审核。':'一次请求，回答之外再给出关键理解。可跳过，不会自动记作你的要求。'}</p>`:''}`;
    $('#iaLibrary').hidden=!eligible.length;
    $('#iaOptions').innerHTML=eligible.map(option).join('');
    preview();
  }
  function sync(){
    for(const node of root.querySelectorAll('[data-use]'))node.checked=selected.has(node.dataset.use);
    for(const node of root.querySelectorAll('[data-act="use"]'))node.textContent=selected.has(node.closest('[data-item]').dataset.item)?'取消选用':'下次选用';
    preview();
  }
  function choose(id,on){
    if(on&&selected.size>=20&&!selected.has(id)){say('每次最多选用 20 条。');sync();return}
    if(on)selected.add(id);else selected.delete(id);
    say('');sync();
  }
  const editing=()=>$('.ia-form:not([hidden])');
  root.onchange=e=>{
    if(e.target.id==='iaTurn'){
      if(editing()){e.target.value=current||'';say('请先保存或取消正在编辑的内容。');return}
      current=e.target.value;say('');draw();
    }else if(e.target.dataset.use)choose(e.target.dataset.use,e.target.checked);
    else if(e.target.id==='align')changed();
  };
  root.onclick=async e=>{
    const action=e.target.closest('[data-act]')?.dataset.act;
    if(!action||saving)return;
    const node=e.target.closest('[data-item]'),id=node?.dataset.item;
    const form=node?.querySelector('.ia-form');
    if(action==='clear'){selected.clear();sync();return}
    if(action==='use'){choose(id,!selected.has(id));return}
    if(editing()&&editing()!==form)return say('请先保存或取消正在编辑的内容。');
    say('');
    if(action==='reuse'){
      const source=state.history.find(t=>t.turnId===current),input=document.querySelector('#prompt');
      if(!source)return;
      if(input.value.trim()&&input.value!==source.prompt&&!confirm('要用这轮提问替换输入框中的草稿吗？'))return;
      input.value=source.prompt;input.focus();
      say('只填回了提问，未发送。请核对任务类型、材料和引用清单。');return;
    }
    if(action==='edit'){
      form.hidden=false;node.querySelector('.ia-actions').hidden=true;form.querySelector('textarea').focus();return;
    }
    if(action==='cancel'){
      form.hidden=true;node.querySelector('.ia-actions').hidden=false;node.querySelector('.ia-edit').focus();return;
    }
    const edit=action==='apply'||action==='save';
    const correction=edit?form.querySelector('textarea').value.trim():undefined;
    if(edit&&!correction)return say('请先写下你的想法。');
    if(action==='apply'&&!selected.has(id)&&selected.size>=20)return say('每次最多选用 20 条，请先取消一条或只保存。');
    saving=true;root.setAttribute('inert','');
    try{
      if(action==='demo'){
        const data=await call('intentDemo',{project});Object.assign(state,data);
        current=data.history.find(t=>t.demo).turnId;history();draw();return;
      }
      const status=edit?'corrected':action;
      const result=await call('intent',{project,id,status,correction,version:state.alignment.version});
      state.alignment=result.alignment;
      selected.delete(id);if(action==='apply')selected.add(id);
      draw();
      say(action==='apply'?'已选用你的表述。下一次只引用纠正后的文字。':usable({status})?'已保存到本项目，选用后才随请求发送。':'已更新，不会作为已确认意图引用。');
    }catch(err){say(err.message)}finally{saving=false;root.removeAttribute('inert')}
  };
  return {
    draw,
    request(){
      if(saving||editing())throw Error('请先保存或取消正在编辑的理解。');
      return {align:$('#align').checked,intentRef:selected.size?{version:state.alignment.version,ids:choices().map(i=>i.id)}:undefined};
    },
    label(){
      const texts=choices().map(effective);
      return ($('#align').checked?' · 含意图复述':' · 不要求复述')+(texts.length?'\n本次引用的意图：\n'+texts.map(t=>'• '+t).join('\n'):' · 未选用项目意图');
    },
    receive(final){
      selected.clear();current=final.turnId;state.alignment=final.alignment;say('');draw();
    }
  };
}
