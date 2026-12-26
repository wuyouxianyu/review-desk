import {context} from './shell.mjs';
const $=id=>document.getElementById(id);
const project=new URLSearchParams(location.search).get('project')||'work';
const tag=(name,text='',cls='')=>{const e=document.createElement(name);e.textContent=text;e.className=cls;return e};
const date=s=>new Date(s).toLocaleString('zh-CN',{hour12:false});
const titleOf=d=>d.kind==='file'?`${d.name} · v${d.version}`:`已确认决策 · ${d.version}`;
const drafts=new Set();
let data,current,editing,busy=false,shown=0,query='';
function notice(message='',error=false){
  const out=$('notice');out.hidden=!message;out.textContent=message;out.className=error?'kb-error':'';
  if(error)out.scrollIntoView({block:'center'});
}
async function act(fn){if(busy)return;busy=true;notice();try{await fn()}catch(e){notice(e.message,true)}finally{busy=false}}
async function call(action,fields={}){
  const res=await fetch('/internal/knowledge',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify({project,action,...fields})});
  const out=await res.json();if(!res.ok)throw Error(out.error);return out;
}
const leave=()=>!drafts.size||confirm('有未保存的内容，放弃并继续？');
window.addEventListener('beforeunload',e=>{if(drafts.size){e.preventDefault();e.returnValue=''}});
function panel(id){for(const section of ['editor','empty','view'])$(section).hidden=section!==id}
function showList(rows,isSearch=false){
  const list=$('sources');list.replaceChildren();
  if(!rows.length)list.append(tag('p',isSearch?'没有匹配的片段':'暂无项目资料','kb-hint'));
  for(const d of rows){
    const btn=tag('button','','kb-source');
    if(current?.name===d.name&&current.kind===d.kind)btn.setAttribute('aria-current','true');
    const info=isSearch?`${d.from?'L'+d.from+' · ':''}${d.excerpt}`:`${d.kind==='file'?'资料':'决策'}　${d.count} 段　·　${d.chars.toLocaleString()} 字符`;
    btn.append(tag('b',titleOf(d)),tag('span',info));
    btn.onclick=()=>act(async()=>{if(leave())await openDoc(d,d.part)});list.append(btn);
  }
}
async function results(){
  if(!query)return showList(data.docs);
  const {hits,limited}=await call('search',{query});showList(hits,true);
  if(limited)$('sources').append(tag('p','显示前 60 个结果，请缩小搜索范围。','kb-hint'));
}
async function refresh(){
  data=await call('catalog');
  $('scope').replaceChildren(...[...new Set([project,'work',...data.projects])].map(p=>new Option(p,p)));
  $('scope').value=project;
  const {docs,snapshots}=data;
  const metrics=[['项目资料',docs.filter(r=>r.kind==='file').length],['已确认决策与前提',docs.find(d=>d.kind==='decisions')?.count||0],['可引用片段',docs.reduce((n,d)=>n+d.count,0)],['近期引用减少的字节',snapshots.reduce((n,s)=>n+s.avoidedBytes,0)]];
  $('stats').replaceChildren(...metrics.map(([k,v])=>{const item=tag('div');item.append(tag('span',k),tag('strong',v.toLocaleString()));return item}));
  $('snapshots').replaceChildren();
  if(!snapshots.length)$('snapshots').append(tag('p','还没有引用记录。在 AI 工作区预览并发送后，来源和版本会显示在这里。','kb-hint'));
  for(const s of snapshots){
    const row=tag('div','','kb-snapshot');
    row.append(tag('b',date(s.created)+'　'+(s.mode==='compact'?'摘要优先':'原文')),
      tag('span',s.sources.map(d=>titleOf(d)+(d.parts?' · 指定 '+d.parts.length+' 段':'')).join('　/　')),
      tag('span',`${s.summaries} 摘要 · ${s.count-s.summaries} 原文　${s.rawBytes.toLocaleString()} → ${s.sentBytes.toLocaleString()} B`,'kb-hint'));
    const detail=tag('details');detail.append(tag('summary','查看此次引用内容'));
    detail.ontoggle=async()=>{if(!detail.open||detail.childElementCount!==1)return;const pre=tag('pre','正在读取…');detail.append(pre);try{const r=await call('snapshot',{seq:s.seq});pre.textContent=JSON.stringify(r.packet,null,2)}catch(e){pre.textContent=e.message}};
    row.append(detail);$('snapshots').append(row);
  }
  await results();
}
function drawBlock(d,b,i){
  const box=tag('section','','kb-block');box.dataset.part=b.part;
  const head=tag('div','','kb-row spread');
  head.append(tag('b',d.kind==='file'?`${i+1}　L${b.from}–${b.to}　${b.section}`:b.section));
  if(d.kind==='file')head.append(tag('span',b.reused?'未变化':d.version===1?'初始版本':'新增或变化',b.reused?'kb-chip':'kb-chip new'));
  box.append(head,tag('pre',b.text,'kb-source-text'));
  if(d.kind==='file'&&d.version===d.latest){
    const details=tag('details'),summary=tag('summary'),editor=tag('textarea'),save=tag('button','确认摘要','primary'),msg=tag('span','','kb-hint');
    const label=()=>{summary.textContent=b.summary?'已确认摘要 · '+b.summary:'添加摘要 · 默认发送原文'};label();
    editor.rows=3;editor.maxLength=1200;editor.value=b.summary;editor.setAttribute('aria-label',`第 ${i+1} 段摘要`);editor.placeholder='写下保留的事实与限制。清空并确认可恢复原文。';
    editor.oninput=()=>{if(editor.value!==b.summary)drafts.add(editor);else drafts.delete(editor);msg.textContent=''};
    save.onclick=()=>act(async()=>{
      const text=editor.value.trim();if(!text&&b.summary&&!confirm('停用本段摘要，今后改用原文？'))return;
      const r=await call('brief',{name:d.name,version:d.version,part:b.part,hash:b.hash,revision:b.revision,summary:text,confirmed:true});
      b.revision=r.revision;b.summary=text;if(editor.value.trim()===text){drafts.delete(editor);editor.value=text;msg.textContent=text?'已保存 · 仅在摘要优先模式使用':'已恢复原文'}else msg.textContent='另有编辑尚未保存';label();
    });
    const row=tag('div','','kb-row');row.append(save,msg);details.append(summary,editor,row);box.append(details);
  }
  $('blocks').append(box);
}
function more(end=shown+30){const d=current;while(shown<Math.min(end,d.blocks.length)){drawBlock(d,d.blocks[shown],shown);shown++}$('more').hidden=shown>=d.blocks.length}
async function openDoc(ref,part){
  const d=await call('read',{name:ref.name,kind:ref.kind,version:ref.version});
  current=d;drafts.clear();panel('view');$('title').textContent=d.name;
  const file=d.kind==='file';$('versions').hidden=!file;$('edit').hidden=!file||d.latest!==d.version;
  $('versions').replaceChildren();
  if(file){for(let n=d.latest;n>=1;n--)$('versions').add(new Option(`v${n}`+(n===d.latest?' · 当前':''),n));$('versions').value=String(d.version)}
  $('revisionInfo').textContent=`${titleOf(d)}　·　${date(d.created)}　·　${d.blocks.length} 段`;
  const reused=d.blocks.filter(b=>b.reused).length;
  $('delta').textContent=!file?'只读 · 仅展示已提交方案的固定前提、保留项和明确另案，不代表执行授权。':d.version!==d.latest?'历史原文 · 只读，不能作为当前版本发送。':d.version===1?'按段确认摘要。原文始终保留，不调用模型。':`与上一版相比，${reused} 段未变，${d.blocks.length-reused} 段新增或变化。变化段须重新确认摘要。`;
  $('blocks').replaceChildren();shown=0;const index=part?d.blocks.findIndex(b=>b.part===part):-1;more(Math.max(30,index+1));await results();
  if(index>=0)$('blocks').children[index].scrollIntoView({block:'center'});else if(innerWidth<820)$('view').scrollIntoView({block:'start'});
}
function edit(name='',text='',version=0){
  if(!leave())return;drafts.clear();editing={version,text};panel('editor');
  $('name').value=name;$('name').readOnly=!!version;$('text').value=text;editing.initial=$('text').value;
  $('editTitle').textContent=version?`修订资料 · 基于 v${version}`:'新建资料';
  if(!version&&(name||text))drafts.add('doc');$(version?'text':'name').focus();
}
$('add').onclick=$('first').onclick=()=>edit();
$('sample').onclick=()=>edit('产品发布约定.md','# 发布前检查\n上线前需要跑完回归测试，保留测试记录与界面截图。运行成功不能代替人工验收，外部发布需要单独授权。\n\n# 交付范围\n这轮只交付本地预览版本，不发布到外部平台。');
$('importFile').onclick=()=>$('upload').click();
$('upload').onchange=()=>act(async()=>{
  const file=$('upload').files[0];$('upload').value='';if(!file)return;
  if(!/\.(txt|md|json)$/i.test(file.name)||file.size>2000000)throw Error('请选择不超过 2 MB 的 TXT、MD 或 JSON 文件');
  const body=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  if(body.length>500000||!body.trim())throw Error('正文须为 1–500000 字符');
  if(/\.json$/i.test(file.name))JSON.parse(body);
  const prior=data.docs.find(d=>d.kind==='file'&&d.name===file.name);
  if(prior&&!confirm('同名资料已存在。基于它建立新版本？原版本会保留。'))return;
  edit(file.name,body,prior?.version);drafts.add('doc');
});
$('edit').onclick=()=>edit(current.name,current.blocks.map(b=>b.text).join(''),current.version);
$('editor').oninput=()=>drafts.add('doc');
$('editor').onsubmit=e=>{e.preventDefault();act(async()=>{
  const name=$('name').value.trim(),value=$('text').value;
  const text=value===editing.initial?editing.text:editing.text.includes('\r\n')?value.replaceAll('\n','\r\n'):value;
  const r=await call('save',{name,text,version:editing.version,confirmed:true});
  drafts.clear();query='';$('query').value='';await refresh();await openDoc({kind:'file',name,version:r.version});
  notice(r.changed?`已保存 ${name} · v${r.version}`:'内容未变化，未重复建版。');
})};
$('cancel').onclick=()=>{if(leave()){drafts.clear();panel(current?'view':'empty')}};
$('versions').onchange=()=>act(async()=>{try{if(leave())await openDoc({...current,version:Number($('versions').value)})}finally{$('versions').value=String(current.version)}});
$('more').onclick=()=>more();
$('searchForm').onsubmit=e=>{e.preventDefault();act(async()=>{query=$('query').value.trim();await results()})};
$('query').oninput=()=>{if(!$('query').value){query='';showList(data.docs)}};
$('newProject').onclick=()=>{const p=prompt('输入项目 ID（字母或数字开头，可含 _ 和 -）');if(!p)return;if(!/^[a-z0-9][\w-]{0,63}$/i.test(p))return notice('项目 ID 无效',true);location.href='/knowledge?project='+p};
$('scope').onchange=()=>{location.href='/knowledge?project='+$('scope').value};
context(project);$('toAI').href='/#!ai/'+project;
await act(async()=>{await refresh();if(data.docs.length)await openDoc(data.docs[0]);else panel('empty')});
