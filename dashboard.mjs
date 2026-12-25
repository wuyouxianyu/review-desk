const node=(p,tag,text='',cls='')=>{const x=document.createElement(tag);x.textContent=text;x.className=cls;p.append(x);return x};
const pick=(p,label,rows)=>{const s=node(p,'select');s.setAttribute('aria-label',label);for(const r of rows)s.add(new Option(r.revision+' · '+r.title,r.revision));return s};
const votes={keep:'保留',change:'修改',no:'否决',alt:'另案',later:'再议'};
const get=async path=>{const r=await fetch(path);if(!r.ok)throw Error('无法加载审核记录');return r.json()};
export async function dashboard(p,b){
 const box=document.getElementById('overview'),history=b.rounds;
 const isCheck=r=>b.jobs.some(j=>j.review&&'job-'+j.id===r.revision);
 const count=history.filter(x=>!x.submitted).length;
 const metrics=node(box,'div','','metrics');
 for(const [name,value] of [['审核轮次',history.length],['待提交',count],['执行记录',b.jobs.length],['待查异常',b.jobs.filter(j=>j.issues.length).length]]){const tile=node(metrics,'div');node(tile,'span',name);node(tile,'strong',value)}
 if(!history.length){const start=node(box,'article','','intro');node(start,'small','开始第一轮');node(start,'h2','先把需要决定的事列出来。');node(start,'p','从已有方案开始，或用本机示例体验审核、派工和返工。');node(start,'a','打开审核档案 →','launch').href='/';node(start,'a','　用 AI 起草 →').href='/#!ai/'+p;return}
 const round=history.find(x=>!isCheck(x)),job=b.jobs.find(j=>round?j.source===round.revision||j.source?.startsWith('job-'):true);
 const latest=history[0],cache=new Map(),load=r=>{if(!cache.has(r))cache.set(r,get('/api/rounds/'+p+'/'+r));return cache.get(r)};
 const focus=node(box,'article','','intro');node(focus,'small','最近轮次 · '+latest.revision);node(focus,'h2',latest.title);
 const progress=node(focus,'progress');progress.max=latest.total;progress.value=latest.selected;
 node(focus,'p',`${latest.selected} / ${latest.total} 已选择 · ${latest.submitted?'已提交':'尚未提交'}（已选择不代表通过）`);
 const stages=node(focus,'div','','stages');
 const matches=new Set(round?[round.revision]:[]);let current;
 for(const j of [...b.jobs].reverse())if(matches.has(j.source)||(!round&&!j.source)){current=j;if(j.review)matches.add('job-'+j.id)}
 const check=current?.review&&history.find(r=>r.revision==='job-'+current.id);
 const closed=check?.submitted&&Object.values((await load(check.revision)).answers.entries).filter(a=>a.v==='keep').length===check.total;
 for(const [name,ok] of [['方案',round],['已提交',round?.submitted],['已派发',current],['正常退出',current?.state==='finished'],['验收通过',closed]])node(stages,'span',(ok?'✓ ':'○ ')+name,ok?'done':'');
 node(focus,'a',latest.submitted?'查看本轮 →':'继续审核 →','launch').href='/#'+p+'/'+latest.revision;
 const card=node(box,'article');node(card,'small','DECISIONS　/　按轮次查看');node(card,'h2','决策关联图');
 const select=pick(card,'查看轮次',history),graph=node(card,'div');
 const diff=node(box,'article');node(diff,'h2','版本差异');const pair=node(diff,'div','','pair');
 const left=pick(pair,'原版本',history),right=pick(pair,'新版本',history);left.selectedIndex=history.length>1?1:0;
 const changes=node(diff,'div');
 const items=d=>new Map(d.batches.flatMap(g=>g.items.map(x=>[x.id,{...x,batch:g.id}])));
 async function draw(){
  const id=select.value,r=await load(id);if(id!==select.value)return;
  const m=items(r.document),edges=new Map([...m.keys()].map(k=>[k,new Set()]));
  for(const [k,x] of m)for(const other of x.related||[]){edges.get(k).add(other);edges.get(other).add(k)}
  graph.replaceChildren();node(graph,'p','点击条目查看直接关联。连线表示相互影响，不推断执行先后。','muted');
  const nodes=node(graph,'div','','net'),detail=node(graph,'div','','detail');
  const desc=k=>k+' · '+m.get(k).title+' / '+(votes[r.answers.entries[k]?.v]||'未选');
  function highlight(k){
   for(const b of nodes.children)b.className=b.dataset.key===k?'primary':edges.get(k).has(b.dataset.key)?'neighbor':'';
   detail.replaceChildren();node(detail,'strong',desc(k));node(detail,'p',m.get(k).proposal);
   if(!edges.get(k).size)node(detail,'span','没有直接关联');
   for(const n of edges.get(k)){const line=node(detail,'div','','edge');node(line,'b',k);node(line,'i');node(line,'button',desc(n)).onclick=()=>highlight(n)}
  }
  for(const k of m.keys()){const btn=node(nodes,'button',k+' · '+edges.get(k).size);btn.dataset.key=k;btn.title=desc(k);btn.onclick=()=>highlight(k)}
  highlight([...m.keys()].find(k=>edges.get(k).size)||m.keys().next().value);
 }
 async function compare(){
  const a=left.value,c=right.value;changes.replaceChildren();if(a===c){node(changes,'p','请选择两个不同轮次进行比较。');return}
  const [l,r]=await Promise.all([load(a),load(c)]);if(a!==left.value||c!==right.value)return;
  const old=items(l.document),next=items(r.document);let n=0;const badge=node(changes,'p');
  function compareField(k,x,y){if(JSON.stringify(x)===JSON.stringify(y))return;const row=node(changes,'details');node(row,'summary',(x===undefined?'新增':y===undefined?'删除':'变更')+' · '+k);const cols=node(row,'div','','compare');for(const [label,v] of [[a,x],[c,y]]){const cell=node(cols,'div');node(cell,'small',label);node(cell,'pre',v===undefined?'—':typeof v==='string'?v:JSON.stringify(v,null,2))}n++}
  for(const k of ['name','title','lead','overview','fixed','scope','sections','notes'])compareField('全案 / '+k,l.document[k],r.document[k]);
  const groups=d=>d.batches.map(({items,...g})=>({...g,order:items.map(i=>i.id)}));compareField('批次与顺序',groups(l.document),groups(r.document));
  for(const k of new Set([...old.keys(),...next.keys()])){compareField(k+' · '+(next.get(k)||old.get(k)).title,old.get(k),next.get(k));compareField(k+' · 选择及批注',l.answers.entries[k],r.answers.entries[k])}
  badge.textContent=n?`${n} 处差异 · 点击展开前后内容`:'方案与意见一致';
 }
 select.onchange=draw;left.onchange=right.onchange=compare;await Promise.all([draw(),compare()]);
}
export async function attachments(box,project,revision){
 const api=async(action,data={})=>{const r=await fetch('/internal/desk',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify({project,revision,action,...data})});const out=await r.json();if(!r.ok)throw Error(out.error);return out};
 const r=await get('/api/rounds/'+project+'/'+revision);node(box,'h3','运行证据 · 本机留存');const status=node(box,'p','','muted'),list=node(box,'div');
 async function reload(){const rows=await api('list');list.replaceChildren();for(const x of rows){const a=node(list,'button',`${x.item} · ${x.name} · ${x.bytes} B`);a.title='SHA-256: '+x.digest;a.onclick=async()=>{try{const {data}=await api('download',{id:x.id});const u=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'application/octet-stream'}));const ref=document.createElement('a');ref.href=u;ref.download=x.name;ref.click();setTimeout(()=>URL.revokeObjectURL(u),10000)}catch(e){status.textContent=e.message}}}if(!rows.length)node(list,'small','本轮尚无附件')}
 if(!r.submitted){const sel=node(box,'select');sel.id='proofItem';for(const i of r.document.batches.flatMap(b=>b.items))sel.add(new Option(i.id+' · '+i.title,i.id));const input=node(box,'input');input.type='file';input.id='proof';input.accept='.txt,.md,.csv,.json,.log,.jpg,.jpeg,.png,.webp';const upload=node(box,'button','保存附件');upload.id='attach';upload.onclick=async()=>{const file=input.files[0],item=sel.value;if(!file||!file.size||file.size>5242880){status.textContent='请选择 1 B 至 5 MiB 的文件';return}if(!confirm(`将 ${file.name} 绑定至 ${revision} / ${item}，仅存本机，不可覆盖。请先去除敏感信息。`))return;upload.disabled=true;try{const bytes=new Uint8Array(await file.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));await api('attach',{item,name:file.name,data:btoa(raw),confirmed:true});input.value='';status.textContent='已保存到本轮；不会自动判定通过';await reload()}catch(e){status.textContent=e.message}finally{upload.disabled=false}}}
 await reload();
}
