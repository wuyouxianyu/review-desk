// Pure domain code. No file system, browser globals, storage or network.
export const DOC = 'batch-review/document@1';
export const ANSWERS = 'batch-review/answers@1';
export const CHOICES = Object.freeze({keep:'保留', change:'修改', alt:'用另案', no:'否决', later:'再议'});
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const ensure = (ok, msg) => { if (!ok) throw new Error(msg); };
const okId = x => typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x);
function fields(o, names, at) {
  ensure(plain(o), at+' 应为对象');
  for (const k of Object.keys(o)) ensure(names.includes(k), at+' 出现未知字段 '+k);
}
function text(v, at, required=true) {
  if (!required && v===undefined) return '';
  ensure(typeof v==='string' && (!required || v.trim()), at+' 应为'+(required?'非空':'')+'文本');
  return v;
}
function list(v, at, optional=false) {
  if (optional && v===undefined) return [];
  ensure(Array.isArray(v) && (optional || v.length>0), at+' 应为'+(optional?'':'非空')+'数组');
  return v;
}
function immutable(x) {
  if (x && typeof x==='object') {
    Object.values(x).forEach(immutable);
    Object.freeze(x);
  }
  return x;
}
// A content label for separating browser drafts. Not a security boundary.
function labelOf(value) {
  const s=JSON.stringify(value);
  let n=2166136261;
  for(let i=0; i<s.length; i++) n=Math.imul(n^s.charCodeAt(i),16777619);
  return (n>>>0).toString(16).padStart(8,'0');
}

export function normalizeDocument(raw) {
  fields(raw,['format','project','revision','name','title','lead','overview','fixed','scope','sections','batches','notes','legacy'],'document');
  ensure(raw.format===DOC,'文档版本应为 '+DOC);
  for (const k of ['project','revision']) ensure(okId(raw[k]),k+' 需要 1–64 位英文、数字、连字符或下划线，首位是字母或数字');
  const d={format:DOC,project:raw.project,revision:raw.revision};
  for (const k of ['name','title','lead','overview','fixed','scope']) d[k]=text(raw[k],k,['name','title','lead'].includes(k));
  d.overview ||= '完整方案';
  d.sections=list(raw.sections,'sections').map((s,n)=>{
    const at='sections['+n+']';
    fields(s,['title','nav','paragraphs'],at);
    return {title:text(s.title,at+'.title'),nav:text(s.nav,at+'.nav',false),
      paragraphs:list(s.paragraphs,at+'.paragraphs').map((t,j)=>text(t,at+'.paragraphs['+j+']'))};
  });
  const used=new Set(), ids=new Set();
  const register=(x,at)=>{
    ensure(okId(x),at+' 的 ID 不合法');
    ensure(!used.has(x.toLowerCase()),at+' 重复 ID '+x);
    used.add(x.toLowerCase());
    return x;
  };
  d.batches=list(raw.batches,'batches').map((g,n)=>{
    const at='batches['+n+']';
    fields(g,['id','name','focus','intro','items'],at);
    return {id:register(g.id,at),name:text(g.name,at+'.name'),focus:text(g.focus,at+'.focus',false),intro:text(g.intro,at+'.intro',false),
      items:list(g.items,at+'.items').map((q,j)=>{
        const row=at+'.items['+j+']';
        fields(q,['id','title','proposal','impact','alternative','related'],row);
        const id=register(q.id,row);
        ids.add(id);
        const related=list(q.related,id+'.related',true).slice();
        ensure(related.every(okId) && !related.includes(id) && new Set(related).size===related.length,id+' 关联项格式错误、重复或引用自身');
        return {id,title:text(q.title,id+'.title'),proposal:text(q.proposal,id+'.proposal'),
          impact:text(q.impact,id+'.impact',false),alternative:text(q.alternative,id+'.alternative',false),related};
      })};
  });
  for (const g of d.batches) for (const q of g.items) for(const other of q.related)
    ensure(ids.has(other),q.id+' 关联了不存在的条目 '+other);
  d.notes=list(raw.notes,'notes',true).map((v,i)=>{
    fields(v,['title','text'],'notes['+i+']');
    return {title:text(v.title,'note.title'),text:text(v.text,'note.text')};
  });
  if (raw.legacy!==undefined) {
    fields(raw.legacy,['project','serial'],'legacy');
    d.legacy={project:text(raw.legacy.project,'legacy.project'),serial:text(raw.legacy.serial,'legacy.serial')};
  }
  return immutable(d);
}

export function createReview(raw) {
  const doc=normalizeDocument(raw);
  const items=doc.batches.flatMap(g=>g.items);
  const ids=Object.freeze(items.map(q=>q.id));
  const all=new Map(items.map(q=>[q.id,q]));
  const group=new Map(),links=new Map(ids.map(id=>[id,new Set()]));
  for(const g of doc.batches) for(const q of g.items) {
    group.set(q.id,g);
    for (const r of q.related) {links.get(q.id).add(r);links.get(r).add(q.id);}
  }
  const fingerprint=labelOf(doc);
  const key=['batch-review','v1',doc.project,doc.revision,fingerprint].join(':');
  const envelope=entries=>({format:ANSWERS,project:doc.project,revision:doc.revision,fingerprint,entries});
  const empty=()=>envelope({});
  const related=id=>[...(links.get(id)||[])];
  function validEntry(id,entry) {
    ensure(all.has(id),'未知审核项 '+id);
    fields(entry,['v','note'],id);
    ensure(typeof entry.v==='string' && (entry.v===''||own(CHOICES,entry.v)),id+' 的选项不存在');
    ensure(entry.v!=='alt'||all.get(id).alternative.trim(),id+' 没有另案');
    ensure(typeof entry.note==='string',id+' 批注必须为文本');
    return {v:entry.v,note:entry.note};
  }
  function validate(state,{legacy=false}={}) {
    if(legacy && doc.legacy && plain(state) && state.format===undefined) {
      fields(state,['project','serial','entries'],'旧备份');
      ensure(state.project===doc.legacy.project && state.serial===doc.legacy.serial,'旧备份不属于此项目或轮次');
    } else {
      fields(state,['format','project','revision','fingerprint','entries'],'备份');
      ensure(state.format===ANSWERS,'不支持的备份格式');
      ensure(state.project===doc.project,'备份属于其他项目');
      ensure(state.revision===doc.revision,'备份的轮次不同，请通过 carry 迁移');
      ensure(state.fingerprint===fingerprint,'内容已变更，请通过 carry 迁移');
    }
    ensure(plain(state.entries),'缺少审核项 entries');
    const out=Object.create(null);
    for (const [id,o] of Object.entries(state.entries)) {
      const a=validEntry(id,o);
      if(a.v||a.note)out[id]=a;
    }
    return envelope({...out});
  }
  const answer=(state,id)=>own(state.entries,id)?state.entries[id]:{v:'',note:''};
  function change(state,id,patch) {
    fields(patch,['v','note'],'修改');
    const out=validate(state), entry=validEntry(id,{...answer(out,id),...patch});
    if(entry.v||entry.note)out.entries[id]=entry;
    else delete out.entries[id];
    return out;
  }
  function merge(current,incoming,opts={}) {
    const a=validate(current),b=validate(incoming,opts);
    return envelope({...a.entries,...b.entries});
  }
  function summary(state) {
    const z=validate(state),counts=Object.fromEntries(Object.keys(CHOICES).map(k=>[k,0]));
    const pending=[],missing=[],recheck=[],noted=[];
    for(const id of ids) {
      const {v,note}=answer(z,id);
      if (v)counts[v]++; else pending.push(id);
      if(note.trim())noted.push(id);
      if(v==='change'&&!note.trim())missing.push(id);
      if(v==='keep' && related(id).some(r=>['no','alt','change'].includes(answer(z,r).v)))recheck.push(id);
    }
    return {total:ids.length,selected:ids.length-pending.length,counts,pending,missing,recheck,noted};
  }
  function report(state,batchId) {
    const z=validate(state), groups=doc.batches.filter(g=>!batchId||g.id===batchId);
    ensure(groups.length,'未知批次 '+batchId);
    const covered=groups.flatMap(g=>g.items.map(q=>q.id));
    const pending=covered.filter(id=>!answer(z,id).v);
    const out=[doc.name+' · '+doc.title+' · '+doc.revision+' · '+(batchId||'全部')+'审核意见',
      '已选择 '+(covered.length-pending.length)+' / '+covered.length+'，空白和再议均未确认。'];
    for(const g of groups){
      const rows=g.items.filter(q=>own(z.entries,q.id));
      if(!rows.length)continue;
      out.push('','【'+g.id+'　'+g.name+'】');
      for(const q of rows) {
        const a=answer(z,q.id);
        const status=a.v?CHOICES[a.v]:'仅批注，待审';
        out.push(q.id+'　'+q.title+'　'+status+(a.v==='change'&&!a.note.trim()?'（待补改法）':''));
        if(a.v==='alt')out.push('　采用　'+q.alternative);
        if(a.note.trim())out.push('　批注　'+a.note.trim().replace(/\n/g,'\n　　　　'));
      }
    }
    if(pending.length)out.push('','未选择　'+pending.join('、'));
    const revisit=summary(z).recheck.filter(k=>covered.includes(k));
    if(revisit.length)out.push('有关联变更，建议回看　'+revisit.join('、'));
    return out.join('\n');
  }
  return Object.freeze({doc,ids,key,fingerprint,item:id=>all.get(id),batch:id=>group.get(id),related,
    empty,answer,validate,change,merge,summary,report});
}

// Transfer only identical items. Related changes are flagged for a fresh decision.
export function carry(oldReview,oldAnswers,nextReview) {
  const prev=oldReview.validate(oldAnswers),old=oldReview.doc,next=nextReview.doc;
  ensure(old.project===next.project,'迁移需要相同 project');
  ensure(old.revision!==next.revision,'请给新轮次指定新的 revision');
  const same=(id)=>oldReview.item(id)&&nextReview.item(id)&&
    JSON.stringify(oldReview.item(id))===JSON.stringify(nextReview.item(id))&&
    oldReview.batch(id).id===nextReview.batch(id).id&&
    JSON.stringify(oldReview.related(id).sort())===JSON.stringify(nextReview.related(id).sort());
  const unchanged=[],recheck=[],removed=[],entries=Object.create(null);
  for(const [id,a] of Object.entries(prev.entries)) {
    if(!nextReview.item(id)){removed.push(id);continue}
    if(!same(id)||nextReview.related(id).some(x=>!same(x))) {
      recheck.push(id);
      entries[id]={v:'',note:'上轮'+(a.v?CHOICES[a.v]:'批注')+'，内容或关联项有变化，待复审。'+(a.note?'\n'+a.note:'')};
    } else {entries[id]=a;unchanged.push(id)}
  }
  const state=nextReview.validate({...nextReview.empty(),entries});
  return {state,unchanged,recheck,removed,added:nextReview.ids.filter(id=>!oldReview.item(id))};
}
