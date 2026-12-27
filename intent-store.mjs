import {randomUUID} from 'node:crypto';
import {problem} from './provider.mjs';

// These are hypotheses for the user to judge, never votes or executor instructions.
const kinds=['explicit','inferred','question'];
const states=['pending','confirmed','corrected','deferred','rejected'];
const validText=s=>typeof s==='string' && s.trim().length>0 && s.length<=500;
export function alignmentPrompt(structured){
  const shape=structured?'在同一个方案 JSON 顶层追加 intents 数组，不能放入 fixed、章节或审核项。':'只输出一个 JSON 对象，格式 {"answer":"正常回答用户，保留完整内容","intents":[]}。';
  return shape+' intents 给出最影响本次结果的 1–3 条不同理解，每条仅含 kind、text。例如 {"kind":"inferred","text":"你更看重首次上手的速度，所以我优先减少操作步骤。"}。以“我理解你…”的方式说明你认为用户想达成什么、重视什么取舍，以及这如何影响本次方案；不要只是重复任务或陈述你的工作。explicit 仅限用户明确说过的要求；inferred 是你的猜测，不能冒充事实；question 是可能改变结果的待确认问题。不确定就说不确定，不刻意凑数，每条不超过 120 字。不要输出内部推理过程。';
}
export function parseIntents(raw){
  const items=[],seen=new Set();
  if(Array.isArray(raw)) for(const entry of raw.slice(0,5)){
    if(!kinds.includes(entry?.kind)||!validText(entry.text))continue;
    const text=entry.text.trim();
    if(seen.has(text))continue;
    items.push({kind:entry.kind,text});seen.add(text);
  }
  const intentNotice=!items.length?'模型未返回有效的意图复述，已保留原回答。':items.length!==raw.length?'部分复述重复或格式不符，已略过。':undefined;
  return {items,intentNotice};
}
export function effective(item){
  if(item.status==='corrected')return item.correction;
  if(item.status==='confirmed')return item.text;
  return null;
}
export function intentStore(db){
  db.exec(`CREATE TABLE IF NOT EXISTS intent34_items(
    id TEXT PRIMARY KEY, project TEXT NOT NULL, turnId TEXT NOT NULL, kind TEXT NOT NULL,
    text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', correction TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE INDEX IF NOT EXISTS intent34_project ON intent34_items(project);
  CREATE TABLE IF NOT EXISTS intent34_versions(project TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;`);
  const version=p=>db.prepare('SELECT version FROM intent34_versions WHERE project=?').get(p)?.version??0;
  const bump=p=>db.prepare('INSERT INTO intent34_versions VALUES(?,1) ON CONFLICT(project) DO UPDATE SET version=version+1').run(p);
  const list=p=>({version:version(p),items:db.prepare('SELECT id,turnId,kind,text,status,correction FROM intent34_items WHERE project=? ORDER BY rowid').all(p)});
  const find=(p,id)=>{
    if(typeof id!=='string'||id.length>64)problem('理解编号无效');
    const item=db.prepare('SELECT kind,text,status,correction FROM intent34_items WHERE project=? AND id=?').get(p,id);
    if(!item)problem('当前项目中没有这条理解');
    return item;
  };
  function check(p,v){if(v!==version(p))problem('项目理解已变化，请刷新后重新核对',409)}
  // Caller writes the corresponding turn in the same transaction.
  function append(p,turnId,items){
    if(!items.length)return;
    const insert=db.prepare('INSERT INTO intent34_items(id,project,turnId,kind,text) VALUES(?,?,?,?,?)');
    for(const {kind,text} of items)insert.run(randomUUID(),p,turnId,kind,text);
    bump(p);
  }
  function decide(p,b){
    check(p,b.version);
    const prior=find(p,b.id);
    if(prior.kind==='question'&&b.status==='confirmed')problem('请先写下你的回答，不能将问题本身当作偏好');
    if(!states.includes(b.status))problem('请选择有效的意图判断');
    const edit=b.status==='corrected';
    if(edit&&!validText(b.correction))problem('请填写 1–500 字的真实意图');
    if(!edit && b.correction)problem('仅纠正时可提交新表述');
    db.prepare('UPDATE intent34_items SET status=?, correction=? WHERE project=? AND id=?').run(b.status,edit?b.correction.trim():'',p,b.id);
    bump(p);return list(p);
  }
  function resolve(p,ref){
    if(ref==null)return [];
    check(p,ref.version);
    const ids=ref.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>20||new Set(ids).size!==ids.length)problem('请选取 1–20 条不重复的理解');
    return ids.map(id=>{
      const text=effective(find(p,id));
      if(!text)problem('仅能引用已确认或已纠正的理解');
      return text;
    });
  }
  return {list,append,decide,resolve};
}

export const demo={
  prompt:'把 Review Desk 的界面做得更高级一点。',
  text:'建议在项目首页使用渐变背景和浮层动效，让重点更醒目。审核列表保留紧凑布局。',
  items:[
    {kind:'explicit',text:'你想提升 Review Desk 界面的高级感。'},
    {kind:'inferred',text:'我猜你说的高级感是更强的视觉冲击，所以建议增加渐变和动效。'},
    {kind:'question',text:'如果视觉表现和每屏可见的审核条数冲突，是否优先保留信息密度？'}
  ]
};
