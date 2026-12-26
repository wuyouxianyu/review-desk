// Local, project-scoped, immutable source revisions. No model calls in this module.
import {createHash,randomUUID} from 'node:crypto';
import {valid} from './external.mjs';
import {problem} from './provider.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
const json=JSON.stringify;
const bytes=x=>Buffer.byteLength(json(x),'utf8');
const stamp=()=>new Date().toISOString();
const stale=()=>problem('资料、摘要或决策版本已变化，请刷新并重新预览。',409);
const projectId=p=>{if(!valid(p))problem('无效项目 ID');return p};
const PLAN='decisions';
const lineCount=s=>(s.match(/\n/g)||[]).length;

// Preserve every character, including CRLF. Separate paragraphs and headings;
// long unbroken input is split without cutting a surrogate pair.
export function splitBlocks(text){
  const blocks=[];let current='',line=1,heading='';
  function flush(){
    if(!current)return;
    const end=line+lineCount(current);
    blocks.push({from:line,to:Math.max(line,end-Number(current.endsWith('\n'))),hash:hash(current),section:heading,text:current});
    current='';line=end;
  }
  for(const row of text.match(/[^\n]*\n|[^\n]+$/g)??[]){
    const title=/^ {0,3}#{1,6}\s+(.+)/.exec(row);
    if(title){flush();heading=title[1].trim().slice(0,180)}
    if(current.length+row.length>1800 || (row.trim() && /\n[ \t\r]*\n$/.test(current)))flush();
    let i=0;
    while(row.length-i>1800){
      let n=i+1800;
      if(/[\uD800-\uDBFF]/.test(row[n-1])||row[n-1]==='\r'&&row[n]==='\n')n--;
      current=row.slice(i,n);flush();i=n;
    }
    current+=row.slice(i);
  }
  flush();
  if(blocks.length>5000)problem('材料超过 5000 个片段，请拆分后归档');
  return blocks;
}

export function knowledge({db,transaction}){
  db.exec(`CREATE TABLE IF NOT EXISTS kb32_blobs(project TEXT,hash TEXT,body TEXT NOT NULL,PRIMARY KEY(project,hash)) STRICT;
    CREATE TABLE IF NOT EXISTS kb32_revs(project TEXT,name TEXT,version INTEGER,digest TEXT NOT NULL,created TEXT NOT NULL,parts TEXT NOT NULL,PRIMARY KEY(project,name,version)) STRICT;
    CREATE TABLE IF NOT EXISTS kb32_briefs(project TEXT,part TEXT,revision INTEGER,body TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(project,part,revision)) STRICT;
    CREATE TABLE IF NOT EXISTS kb32_snapshots(seq INTEGER PRIMARY KEY,project TEXT NOT NULL,created TEXT NOT NULL,manifest TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS kb32_packets(project TEXT,digest TEXT,body TEXT NOT NULL,PRIMARY KEY(project,digest)) STRICT;
    CREATE INDEX IF NOT EXISTS kb32_recent ON kb32_snapshots(project,seq DESC);`);
  const head=(p,n)=>db.prepare('SELECT * FROM kb32_revs WHERE project=? AND name=? ORDER BY version DESC LIMIT 1').get(p,n);
  const brief=(p,part)=>db.prepare('SELECT revision,body FROM kb32_briefs WHERE project=? AND part=? ORDER BY revision DESC LIMIT 1').get(p,part)??{revision:0,body:''};
  const blockKey=b=>json([b.section,b.hash]);
  function index(p,name,text,created){
    const old=head(p,name),digest=hash(text);
    if(old?.digest===digest)return old.version;
    const version=(old?.version??0)+1,pool=new Map();
    for(const b of old?JSON.parse(old.parts):[]){
      const k=blockKey(b);if(!pool.has(k))pool.set(k,[]);pool.get(k).push(b.part);
    }
    const save=db.prepare('INSERT OR IGNORE INTO kb32_blobs VALUES(?,?,?)');
    const parts=splitBlocks(text).map(({text:body,...b})=>{
      const reuse=pool.get(blockKey(b))?.shift();
      if(!reuse)save.run(p,b.hash,body);
      return {...b,part:reuse??randomUUID(),reused:Boolean(reuse)};
    });
    db.prepare('INSERT INTO kb32_revs VALUES(?,?,?,?,?,?)').run(p,name,version,digest,created,json(parts));
    return version;
  }
  // Also covers the pre-3.2 archive button and materials from offline migration.
  function sync(p){
    const rows=db.prepare(`SELECT name,content,updated FROM materials m WHERE project=? AND NOT EXISTS
      (SELECT 1 FROM kb32_revs k WHERE k.project=m.project AND k.name=m.name)`).all(p);
    for(const r of rows)index(p,r.name,r.content,r.updated);
  }
  function save(p,b){
    const {name,text,version}=b;
    if(b.confirmed!==true||typeof name!=='string'||name!==name.trim()||!name||name.length>180||/[\p{Cc}]/u.test(name)||typeof text!=='string'||!text.trim()||text.includes('\0')||!text.isWellFormed()||text.length>500000)problem('请确认资料，名称 1–180 字，正文 1–500000 字');
    const old=head(p,name);
    if((old?.version??0)!==version)stale();
    const created=stamp(),next=index(p,name,text,created);
    if(next!==version)db.prepare(`INSERT INTO materials(project,name,content,updated) VALUES(?,?,?,?) ON CONFLICT(project,name) DO UPDATE SET content=excluded.content,updated=excluded.updated`).run(p,name,text,created);
    return {name,version:next,changed:next!==version};
  }
  function decisions(p){
    const row=db.prepare(`SELECT revision,document,snapshot,submitted FROM rounds r WHERE project=? AND submitted IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM jobs j WHERE r.revision='job-'||j.id AND json_extract(j.record,'$.project')=r.project AND json_extract(j.record,'$.review') IS NOT NULL) ORDER BY r.id DESC LIMIT 1`).get(p);
    if(!row)return null;
    const doc=JSON.parse(row.document),votes=JSON.parse(row.snapshot).entries,blocks=[];
    function push(part,section,text){blocks.push({part,section,text,hash:hash(text),summary:'',revision:0,reused:false})}
    if(doc.fixed)push('@fixed','固定前提',doc.fixed);
    for(const item of doc.batches.flatMap(b=>b.items)){
      const vote=votes[item.id],alt=vote?.v==='alt';
      if(!(vote?.v==='keep'||alt&&item.alternative))continue;
      const body=alt?item.alternative:item.proposal;
      push(item.id,`${item.id} · ${alt?'用另案':'保留'}`,`${item.title}\n${body}${vote.note?'\n批注：'+vote.note:''}`);
    }
    if(!blocks.length)return null;
    return {kind:PLAN,name:'已确认决策',version:row.revision,created:row.submitted,blocks,digest:hash(json(blocks))};
  }
  function read(p,ref){
    if(ref.kind===PLAN){const d=decisions(p);if(!d||ref.version!=null&&ref.version!==d.version)stale();return d}
    if(ref.kind!=='file'||typeof ref.name!=='string')problem('请选择知识来源');
    const latest=head(p,ref.name);
    if(!latest)problem('本项目无此资料',404);
    const rev=ref.version??latest.version;
    if(!Number.isSafeInteger(rev)||rev<1)problem('版本无效');
    const row=rev===latest.version?latest:db.prepare('SELECT * FROM kb32_revs WHERE project=? AND name=? AND version=?').get(p,ref.name,rev);
    if(!row)problem('找不到此版本',404);
    const get=db.prepare('SELECT body FROM kb32_blobs WHERE project=? AND hash=?');
    const blocks=JSON.parse(row.parts).map(b=>{
      const text=get.get(p,b.hash)?.body;
      if(text==null||hash(text)!==b.hash)problem('资料内容与索引不符，请检查本地备份',409);
      const {revision,body}=brief(p,b.part);
      return {...b,text,summary:body,revision};
    });
    if(hash(blocks.map(b=>b.text).join(''))!==row.digest)problem('版本校验失败',409);
    return {kind:'file',name:row.name,version:row.version,latest:latest.version,digest:row.digest,created:row.created,blocks};
  }
  function reviseBrief(p,b){
    if(b.confirmed!==true||typeof b.summary!=='string'||b.summary.length>1200||typeof b.name!=='string')problem('请确认不超过 1200 字的摘要');
    const row=head(p,b.name);
    if(!row||row.version!==b.version)stale();
    const block=JSON.parse(row.parts).find(x=>x.part===b.part);
    if(!block||block.hash!==b.hash||brief(p,b.part).revision!==b.revision)stale();
    const summary=b.summary.trim();
    if(summary&&summary.length>=db.prepare('SELECT body FROM kb32_blobs WHERE project=? AND hash=?').get(p,block.hash).body.length)problem('摘要应比原文短');
    db.prepare('INSERT INTO kb32_briefs VALUES(?,?,?,?,?)').run(p,b.part,b.revision+1,summary,stamp());
    return {revision:b.revision+1};
  }
  function catalog(p){
    const docs=db.prepare(`SELECT r.name,r.created,r.version,r.digest,json_array_length(r.parts) AS count,
        length(m.content) AS chars FROM kb32_revs r JOIN materials m USING(project,name) WHERE r.project=? AND r.version=
        (SELECT max(x.version) FROM kb32_revs x WHERE x.project=r.project AND x.name=r.name) ORDER BY r.created DESC,r.name`).all(p).map(r=>({...r,kind:'file'}));
    const d=decisions(p);
    if(d)docs.unshift({kind:d.kind,name:d.name,version:d.version,created:d.created,digest:d.digest,count:d.blocks.length,chars:d.blocks.reduce((a,b)=>a+b.text.length,0)});
    const projects=db.prepare(`SELECT project FROM rounds UNION SELECT project FROM spaces UNION SELECT project FROM turns UNION SELECT project FROM materials UNION SELECT project FROM limits31 UNION SELECT json_extract(record,'$.project') FROM jobs ORDER BY 1`).all().map(x=>x.project);
    const snapshots=db.prepare('SELECT seq,created,manifest FROM kb32_snapshots WHERE project=? ORDER BY seq DESC LIMIT 12').all(p).map(({seq,created,manifest})=>({seq,created,...JSON.parse(manifest)}));
    return {project:p,projects,docs,snapshots};
  }
  function search(p,b){
    const query=typeof b.query==='string'?b.query.trim().toLowerCase():'';
    if(!query||query.length>120)problem('请输入 1–120 字的关键词');
    const hits=[];
    for(const r of catalog(p).docs){
      const doc=read(p,r);
      for(const block of doc.blocks){
        const source=[block.text,block.summary,block.section,doc.name].find(x=>x.toLowerCase().includes(query));
        if(!source)continue;
        const start=Math.max(0,source.toLowerCase().indexOf(query)-42);
        hits.push({name:r.name,kind:r.kind,part:block.part,version:r.version,from:block.from,section:block.section,excerpt:source.slice(start,start+190)});
        if(hits.length===60)return {hits,limited:true};
      }
    }
    return {hits,limited:false};
  }
  function build(p,selection){
    const {mode,sources}=selection??{};
    if(!['compact','full'].includes(mode)||!Array.isArray(sources)||!sources.length||sources.length>20)problem('请选择 1–20 份有效来源');
    const keys=new Set(),packet=[],full=[],refs=[],seen=[];let count=0,summaries=0;
    for(const ref of sources){
      if(!ref||typeof ref.name!=='string'||!['file',PLAN].includes(ref.kind))problem('无效来源');
      const key=json([ref.kind,ref.name]);if(keys.has(key))problem('请勿重复选择同一份资料');keys.add(key);
      const doc=read(p,{kind:ref.kind,name:ref.name});
      if(ref.version!==doc.version||ref.name!==doc.name||ref.digest!==doc.digest)stale();
      if(ref.parts!=null&&(!Array.isArray(ref.parts)||!ref.parts.length||new Set(ref.parts).size!==ref.parts.length))problem('片段选择无效');
      const filter=ref.parts?new Set(ref.parts):null;
      const blocks=doc.blocks.filter(b=>!filter||filter.has(b.part));
      if(filter&&blocks.length!==filter.size)stale();
      const selected=[],original=[];
      for(const b of blocks){
        const use=mode==='compact'&&!!b.summary&&bytes(b.summary)+6<bytes(b.text);
        const loc=doc.kind===PLAN?b.section:`L${b.from}–${b.to}`;
        const point={source:loc,...(b.section&&doc.kind==='file'?{heading:b.section}:{})};
        original.push({...point,text:b.text});
        selected.push(use?{...point,summary:b.summary}:original.at(-1));
        seen.push([b.part,b.hash,b.revision]);count++;if(use)summaries++;
      }
      const item={kind:doc.kind,name:doc.name,version:doc.version};
      packet.push({...item,blocks:selected});full.push({...item,blocks:original});
      refs.push({...item,digest:doc.digest,parts:filter?[...filter]:null});
    }
    const rawBytes=bytes(full),sentBytes=bytes(packet);
    if(sentBytes>1400000)problem('引用内容超过 1.4 MB，请减少片段');
    const stats={count,summaries,rawBytes,sentBytes,avoidedBytes:rawBytes-sentBytes};
    const token=hash(json([p,mode,refs,seen,packet]));
    return {packet,token,manifest:{mode,sources:refs,token,...stats}};
  }
  function attach(p,selection,files){
    if(selection?.confirmed!==true)problem('请先预览并确认此次知识引用');
    const built=build(projectId(p),selection);
    if(built.token!==selection.token)stale();
    if(built.packet.some(r=>r.kind==='file'&&files.some(f=>f.name===r.name)))problem('本次附件与知识引用重名，请取消一处勾选');
    return built;
  }
  function route(b){
    const p=projectId(b.project);
    return transaction(()=>{
      sync(p);
      switch(b.action){
        case 'snapshot':{
          if(!Number.isSafeInteger(b.seq))problem('请选择有效的快照');
          const r=db.prepare('SELECT manifest FROM kb32_snapshots WHERE project=? AND seq=?').get(p,b.seq);
          if(!r)problem('找不到该快照',404);
          const d=JSON.parse(r.manifest).packetDigest;
          const packet=db.prepare('SELECT body FROM kb32_packets WHERE project=? AND digest=?').get(p,d)?.body;
          if(!packet||hash(packet)!==d)problem('该快照内容不可用',409);
          return {packet:JSON.parse(packet)};
        }
        case 'catalog':return catalog(p);
        case 'save':return save(p,b);
        case 'read':return read(p,b);
        case 'brief':return reviseBrief(p,b);
        case 'search':return search(p,b);
        case 'preview':return build(p,b);
        default:problem('未知的知识库操作');
      }
    });
  }
  function record(p,manifest,packet){
    const body=json(packet),packetDigest=hash(body);
    db.prepare('INSERT OR IGNORE INTO kb32_packets VALUES(?,?,?)').run(p,packetDigest,body);
    db.prepare('INSERT INTO kb32_snapshots(project,created,manifest) VALUES(?,?,?)').run(p,stamp(),json({...manifest,packetDigest}));
  }
  return {route,attach,record};
}
