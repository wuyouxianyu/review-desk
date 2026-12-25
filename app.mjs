import {createReview,CHOICES} from './core.mjs';
const $=s=>document.querySelector(s), main=$('main');
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const date=s=>new Date(s).toLocaleString('zh-CN',{hour12:false});
const status=s=>$('#status').textContent=s;
const base='/api/rounds';
async function api(url,data){
  const res=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify(data)}:{});
  const result=await res.json();
  if(!res.ok)throw Error(result.error);
  return result;
}
function download(name,data){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.download=name+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function upload(fn){
  const input=document.createElement('input');input.type='file';input.accept='.json';
  input.onchange=async()=>{
    if(!input.files.length)return;
    try{await fn(JSON.parse(await input.files[0].text()))}catch(e){alert(e.message)}
  };
  input.click();
}
async function home(){
  const filter=new URLSearchParams(location.search).get('project');const rows=(await api(base)).filter(r=>!filter||r.project===filter), projects=new Map();
  for(const row of rows){
    if(!projects.has(row.project))projects.set(row.project,[]);
    projects.get(row.project).push(row);
  }
  main.innerHTML=`<div class="hero"><small>PROJECTS　/　项目档案</small><h1>我的审核</h1>
    ${filter?`<a href="/">查看全部项目</a> · ${esc(filter)}`:''}
    <p>${projects.size} 个项目　·　${rows.length} 轮方案　·　${rows.filter(r=>!r.submitted).length} 轮草稿</p>
    <div class="tools"><a class="launch" href="#!ai${filter?'/'+esc(filter):''}">✦ 进入 AI 工作区</a><button id="new">＋ 导入方案 JSON</button><button id="demo">打开中文示例</button><button id="refresh">刷新</button></div></div>
    <div class="grid">${[...projects].map(([key,history])=>`<article><small>${key}　/　${history.length} 轮</small><h2>${esc(history[0].name)}</h2>
    ${history.map(r=>`<a class="row" href="#${key}/${r.revision}"><strong>${r.revision}　${esc(r.title)}</strong><span>${r.submitted?'已提交 · 只读':'草稿'}　${r.selected}/${r.total}　·　${date(r.updated)}　→</span></a>`).join('')}</article>`).join('')||'<article><h2>从一次沿河散步开始</h2>打开示例，读全案、逐条表态，再提交一份本地反馈。也可以导入已有 V1 方案。</article>'}</div>`;
  $('#refresh').onclick=()=>location.reload();
  async function add(document){
    const {project,revision}=createReview(document).doc;
    const sources=rows.filter(r=>r.project===project&&r.submitted).map(r=>r.revision);
    let carry;
    if(sources.length){
      const from=prompt('输入要继承的已提交轮次，留空从零开始：\n'+sources.join('、'),'');
      if(from===null)return;
      if(from.trim())carry=from.trim();
    }
    location.href=(await api(base,{document,carry})).url;
  }
  $('#new').onclick=()=>upload(add);
  $('#demo').onclick=async()=>{
    try{
      const doc=await api('/example.json');
      const existing=rows.find(r=>r.project===doc.project&&r.revision===doc.revision);
      if(existing)location.hash=`${doc.project}/${doc.revision}`;
      else await add(doc);
    }catch(e){alert(e.message)}
  };
}
async function desk(path){
  const url=base+'/'+path;
  let {version,submitted,document:doc,answers,migration:m}=await api(url);
  const review=createReview(doc),name=doc.project+'-'+doc.revision;
  let page=0,dirty=false,saving=null,timer,locked=!!submitted;
  document.title=doc.name+' · '+doc.revision;
  const answer=id=>review.answer(answers,id);
  function saved(){status(submitted?'已提交 · 只读':'✓ 草稿已保存')}
  saved();
  main.innerHTML=`<a href="/">← 所有项目</a><div class="hero"><small>${esc(doc.name)}　/　${doc.project} · ${doc.revision}</small>
    <h1>${esc(doc.title)}</h1><p>${esc(doc.lead)}</p>
    ${m?`<details open><summary>继承自 ${m.from} · 请复核全案和批次语境</summary>原样继承：${m.unchanged.join('、')||'无'}<br>降为待审：${m.recheck.join('、')||'无'}<br>新增：${m.added.join('、')||'无'}　删除：${m.removed.join('、')||'无'}</details>`:''}</div>
    <div class="layout"><aside><article><div id="stats"></div><nav></nav></article><article id="proofBox"></article>
    <div class="tools"><button id="doc">导出方案</button><button id="out">导出意见</button>
    ${submitted?`<span>提交于 ${date(submitted)}</span><a class="launch" href="/projects#${path}">派工 / 返工 →</a><a class="launch" href="#!ai/${path}">用反馈修订下一轮 →</a>`:'<button id="import">导入意见</button><button id="retry" hidden>重试保存</button><button class="primary" id="send">提交本轮</button>'}</div>
    <p id="error" role="alert"></p><span>一般审核不授权执行。自动交付轮次请核对预授权返工提示。</span></aside><section></section></div>`;
  const proof=$('#proofBox');import('./dashboard.mjs').then(m=>m.attachments(proof,doc.project,doc.revision)).catch(e=>proof.textContent=e.message);
  $('#doc').onclick=()=>download(name+'.review',doc);
  $('#out').onclick=()=>download(name+'.answers',answers);
  function error(e){
    status('未保存 · 请检查');$('#error').textContent=e.message;$('#retry').hidden=false;
  }
  // Serialize writes. Edits during a request stay dirty for the next version.
  function flush(){
    clearTimeout(timer);
    if(saving)return saving;
    saving=(async()=>{
      while(dirty){
        dirty=false;
        try{version=(await api(url+'/draft',{version,answers})).version}
        catch(e){dirty=true;throw e}
      }
      $('#error').textContent='';$('#retry').hidden=true;saved();
    })().finally(()=>{saving=null});
    return saving;
  }
  function edit(next){
    answers=next;dirty=true;status('保存中…');update();clearTimeout(timer);
    timer=setTimeout(()=>flush().catch(error),300);
  }
  window.addEventListener('beforeunload',e=>{
    if(dirty||saving){e.preventDefault();e.returnValue=true}
  });
  if(!submitted){
    $('#retry').onclick=()=>flush().catch(error);
    $('#import').onclick=()=>upload(data=>{
      if(locked)return;
      const merged=review.merge(answers,data);
      if(confirm('将合并到当前草稿，备份中同编号的意见会替换当前意见。继续？')){edit(merged);render()}
    });
    $('#send').onclick=async()=>{
      if(locked)return;
      const s=review.summary(answers);
      const activeTicket=doc.revision.startsWith('job-')&&(await api('/internal/tasks',{action:'tickets'})).tickets.find(t=>t.project===doc.project&&'job-'+t.jobs.at(-1)===doc.revision&&t.state==='review');
      const warning=activeTicket&&activeTicket.limit>=activeTicket.jobs.length?'自动交付：提交修改或否决后，将按已授权范围自动重派，含批注，外部执行器可能计费。可先到任务中心撤销。\n':'';
      if(!confirm(warning+`已选 ${s.selected}/${s.total}，未选 ${s.pending.length}，再议 ${s.counts.later}，待补改法 ${s.missing.length}，建议回看 ${s.recheck.length}。\n提交后只读，调用方可读取意见。未选和再议不算同意。确认提交？`))return;
      locked=true;$('#send').disabled=true;render();
      try{
        await flush();await api(url+'/submit',{version});location.reload();
      }catch(e){error(e);locked=false;$('#send').disabled=false;render()}
    };
  }
  function go(n,id){
    page=n;render();
    (id?document.getElementById('q-'+id):$('section')).scrollIntoView({block:'start'});
  }
  function update(){
    const s=review.summary(answers);
    $('#stats').innerHTML=`<strong>已选 ${s.selected} / ${s.total}</strong>　待审 ${s.pending.length}<progress value="${s.selected}" max="${s.total}"></progress>
      <div class="counts">${Object.entries(CHOICES).map(([k,v])=>`<span>${v} ${s.counts[k]}</span>`).join('')}</div>
      ${[['待补改法',s.missing],['建议回看',s.recheck]].map(([label,ids])=>ids.length?`<div class="warn">${label}：${ids.map(id=>`<button data-link="${id}">${id}</button>`).join('')}</div>`:'').join('')}`;
    $('nav').innerHTML=['全案概览',...doc.batches.map(g=>`${g.id} · ${esc(g.name)}　${g.items.filter(q=>answer(q.id).v).length}/${g.items.length}`)].map((text,i)=>`<button data-page="${i}" aria-current="${i===page}">${text}</button>`).join('');
    if(!page)return;
    for(const q of doc.batches[page-1].items){
      const card=document.getElementById('q-'+q.id);
      for(const btn of card.querySelectorAll('[data-v]'))btn.setAttribute('aria-pressed',answer(q.id).v===btn.dataset.v);
      card.querySelector('.hint').textContent=s.recheck.includes(q.id)?'关联项有变动，建议回看':s.missing.includes(q.id)?'请补充具体改法':answer(q.id).v?'':'待审';
      for(const link of card.querySelectorAll('[data-link]'))link.textContent=link.dataset.link+' · '+(CHOICES[answer(link.dataset.link).v]||'待审');
    }
  }
  function item(q){
    const links=review.related(q.id);
    return `<article id="q-${q.id}"><small>${q.id}</small><h3>${esc(q.title)}</h3><p>${esc(q.proposal)}</p>
      ${q.impact?`<p class="muted">影响　${esc(q.impact)}</p>`:''}${q.alternative?`<p class="alt">另案　${esc(q.alternative)}</p>`:''}
      ${links.length?'关联　'+links.map(id=>`<button data-link="${id}"></button>`).join(''):''}
      <div class="tools votes">${Object.entries(CHOICES).map(([k,v])=>`<button data-id="${q.id}" data-v="${k}" ${locked||(k==='alt'&&!q.alternative.trim())?'disabled':''}>${v}</button>`).join('')}</div>
      <textarea aria-label="${q.id} 批注" data-id="${q.id}" placeholder="写下改法、疑问或仅批注…" ${locked?'readonly':''}></textarea><div class="hint"></div></article>`;
  }
  function render(){
    const g=doc.batches[page-1];
    $('section').innerHTML=(g?`<h2>${g.id} · ${esc(g.name)}</h2><p>${esc(g.focus)} ${esc(g.intro)}</p>${locked?'':'<span>重复点击可撤回选择，保留批注。</span>'}${g.items.map(item).join('')}`:
      `<article><h2>${esc(doc.overview)}</h2>${doc.fixed?`<p class="alt">已定　${esc(doc.fixed)}</p>`:''}${doc.scope?`<p>待审　${esc(doc.scope)}</p>`:''}
      ${doc.sections.map(s=>`<h3>${esc(s.title)}</h3>${s.paragraphs.map(p=>`<p>${esc(p)}</p>`).join('')}`).join('')}
      ${doc.notes.map(n=>`<h3>${esc(n.title)}</h3><p>${esc(n.text)}</p>`).join('')}</article>`)+
      `<div class="tools">${page?`<button data-page="${page-1}">← 返回上页</button>`:''}${page<doc.batches.length?`<button class="primary" data-page="${page+1}">${page?'下一批':'开始逐项审核'} →</button>`:'<button data-page="0">回看全案与统计 ↑</button>'}</div>`;
    for(const input of main.querySelectorAll('textarea')){
      const id=input.dataset.id;input.value=answer(id).note;
      input.oninput=()=>{if(!locked)edit(review.change(answers,id,{note:input.value}))};
    }
    update();
  }
  main.onclick=e=>{
    const {page:n,link,id,v}=e.target.dataset;
    if(n!==undefined)go(Number(n));
    if(link)go(review.doc.batches.indexOf(review.batch(link))+1,link);
    if(v&&!locked)edit(review.change(answers,id,{v:answer(id).v===v?'':v}));
  };
  render();
}
window.onhashchange=()=>location.reload();
try{
  if(!location.hash)await home();
  else if(/^#!ai(?:\/[\w-]+(?:\/[\w-]+)?)?$/.test(location.hash))await (await import('./studio.mjs')).studio({$,api,esc,main});
  else if(/^#[\w-]+\/[\w-]+$/.test(location.hash))await desk(location.hash.slice(1));
  else throw Error('无效轮次地址');
}catch(e){main.textContent=e.message+' · 点击顶部审阅台返回首页'}
