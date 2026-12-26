// Explicit opt-in. The browser sends source IDs, not an editable model payload.
export function knowledgePicker({root,project,api,changed}){
  const make=(type,text='',cls='')=>{const n=document.createElement(type);n.textContent=text;n.className=cls;return n};
  const get=id=>root.querySelector('#'+id);
  const call=(action,b={})=>api('/internal/knowledge',{project,action,...b});
  const title=d=>d.name+' · '+(d.kind==='file'?'v':'')+d.version;
  root.innerHTML=`<summary>引用项目知识 <span id="kbState">本次不引用</span></summary>
  <div class="kb-row spread"><a target="_blank" rel="noopener" id="kbManage">管理资料与摘要 ↗</a><button type="button" id="kbRefresh">重新载入</button></div>
  <p class="kb-hint">仅发送选中的片段。摘要优先使用已确认且更短的摘要，其他片段发送原文。勾选后须预览，确认引用不等于发送。</p>
  <div id="kbChoices"></div><div class="kb-row"><select aria-label="引用模式" id="kbMode"><option value="compact">摘要优先</option><option value="full">全部用原文</option></select><button type="button" id="kbPreview">预览引用</button><button type="button" id="kbClear">清空选择</button></div>
  <div id="kbFeedback" role="status"></div><div id="kbPayload" hidden><p id="kbBytes"></p><pre id="kbText"></pre><button class="primary" id="kbApprove" type="button">确认本次引用</button></div>`;
  get('kbManage').href='/knowledge?project='+encodeURIComponent(project);
  let sources=[],ready=false,epoch=0,preview,approved,loading=false;
  const selected=()=>sources.filter(x=>x.check.checked);
  function reset(){
    epoch++;preview=approved=null;get('kbPayload').hidden=true;get('kbText').textContent='';get('kbFeedback').textContent='';
    get('kbState').textContent=selected().length?'待预览确认':'本次不引用';changed();
  }
  function message(e){get('kbFeedback').textContent=e.message}
  async function parts(entry){
    if(entry.loaded)return;
    const {doc:d,area,check}=entry;
    const doc=await call('read',{kind:d.kind,name:d.name,version:d.version});
    if(!area.isConnected)return;
    area.replaceChildren();entry.list=[];
    for(const b of doc.blocks){
      const box=make('input');box.type='checkbox';box.checked=check.checked;
      const line=make('label');line.append(box,document.createTextNode(` ${b.from?'L'+b.from+'–'+b.to:b.section} · ${b.summary?'有摘要':'原文'}　${b.text.slice(0,64)}`));
      entry.list.push({box,id:b.part});area.append(line);
      box.onchange=()=>{const count=entry.list.filter(x=>x.box.checked).length;check.checked=count>0;check.indeterminate=count>0&&count<entry.list.length;reset()};
    }
    entry.loaded=true;
  }
  async function load(){
    if(loading)return;
    loading=true;sources=[];reset();const list=get('kbChoices');list.replaceChildren(make('p','正在读取项目目录…'));
    try{
      const {docs}=await call('catalog');list.replaceChildren();ready=true;
      if(!docs.length)list.append(make('p','暂无可引用的内容。可先归档材料或在知识库新建资料。','kb-hint'));
      for(const d of docs){
        const row=make('div','','kb-pickrow'),line=make('div','','kb-row spread'),label=make('label'),check=make('input'),toggle=make('button','选片段'),area=make('div','','kb-parts');
        check.type='checkbox';toggle.type='button';area.hidden=true;label.append(check,document.createTextNode(` ${title(d)} · ${d.count} 段`));
        const entry={doc:d,check,area,list:[]};sources.push(entry);
        check.onchange=()=>{for(const {box} of entry.list)box.checked=check.checked;reset()};
        toggle.onclick=async()=>{area.hidden=!area.hidden;toggle.textContent=area.hidden?'选片段':'收起';if(!area.hidden&&!entry.loaded){toggle.disabled=true;try{await parts(entry)}catch(e){message(e)}finally{toggle.disabled=false}}};
        line.append(label,toggle);row.append(line,area);list.append(row);
      }
    }catch(e){ready=false;list.replaceChildren();message(e)}finally{loading=false}
  }
  root.ontoggle=()=>{if(root.open&&!ready)load()};
  get('kbRefresh').onclick=load;get('kbMode').onchange=reset;
  function clear(){for(const x of sources){x.check.checked=x.check.indeterminate=false;for(const {box} of x.list)box.checked=false}reset()}
  get('kbClear').onclick=clear;
  get('kbPreview').onclick=async()=>{
    reset();const marker=epoch;
    if(!selected().length){get('kbFeedback').textContent='请先选择来源或片段。';return}
    const refs=selected().map(({doc:d,list,check})=>({kind:d.kind,name:d.name,version:d.version,digest:d.digest,parts:check.indeterminate?list.filter(x=>x.box.checked).map(x=>x.id):null}));
    try{
      const v=await call('preview',{mode:get('kbMode').value,sources:refs});if(marker!==epoch)return;
      preview=v.manifest;get('kbPayload').hidden=false;get('kbApprove').hidden=false;
      get('kbBytes').textContent=`${preview.summaries} 段摘要 + ${preview.count-preview.summaries} 段原文 · 同选区 ${preview.rawBytes.toLocaleString()} → ${preview.sentBytes.toLocaleString()} B，减少 ${preview.avoidedBytes.toLocaleString()} B。仅比较知识字段，不等于 Token 或账单降幅。`;
      get('kbText').textContent=JSON.stringify(v.packet,null,2);
    }catch(e){if(marker===epoch)message(e)}
  };
  get('kbApprove').onclick=()=>{
    if(!preview)return;
    approved={mode:preview.mode,sources:preview.sources,token:preview.token,confirmed:true};
    get('kbApprove').hidden=true;get('kbState').textContent=`已确认 ${preview.count} 段 · ${preview.sentBytes.toLocaleString()} B`;changed();
  };
  return {
    label(){return approved?'、知识引用：'+approved.sources.map(title).join(' / ')+`（${preview.count} 段，含 ${preview.summaries} 段摘要）`:selected().length?'、知识引用待确认':''},
    value(){if(selected().length&&!approved){root.open=true;throw Error('知识引用尚未确认，请先预览确认或清空选择。')}return approved??undefined},
    clear,
    invalidate(){reset();root.open=true;get('kbFeedback').textContent='来源已更新，请重新载入后再勾选。'}
  };
}
