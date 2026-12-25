import {valid} from './external.mjs';
import {createReview} from './core.mjs';
const clean=s=>s.replace(/\s+/g,' ').trim();
const reasons={failed:'执行器异常退出或没有有效输出。检查安装、授权及错误日志。',timeout:'超出时间限制。缩小任务范围或调整超时后重试。',interrupted:'服务中断。核查原进程与残留输出后再重试。',limit:'超过输出上限。缩小分析范围并限制报告长度。',stopped:'人工停止。未产生验收结论。'};
export function issues(j){return reasons[j.state]?[reasons[j.state],...j.criteria.split('\n').filter(Boolean).map(s=>'缺少完成证据：'+s)]:[]}
export function workflow({db,fail,lookup,list}){
 db.exec('CREATE TABLE IF NOT EXISTS materials (project TEXT, name TEXT, content TEXT, updated TEXT, PRIMARY KEY(project,name))');
 const jobs=p=>db.prepare("SELECT record FROM jobs WHERE json_extract(record,'$.project')=? ORDER BY rowid DESC").all(p).map(r=>JSON.parse(r.record));
 const docs=p=>db.prepare('SELECT name,content AS text,updated FROM materials WHERE project=? ORDER BY updated DESC').all(p);
 function scope(project,source,retry){
  if(!valid(project)||!valid(source))fail(400,'项目或版本无效');
  const row=lookup(project,source);if(!row.snapshot)fail(409,'先提交审核意见');
  const review=createReview(JSON.parse(row.document)),a=JSON.parse(row.snapshot).entries;
  const history=jobs(project),parent=history.find(j=>j.review&&'job-'+j.id===source);
  const kind=parent?'rework':'plan';const latest=history.find(j=>j.source===source);
  if(latest&&(!reasons[latest.state]||(retry&&latest.id!==retry)))fail(409,'该版本已派工，请查看最新任务或验收轮次');
  if(!parent){const revisions=db.prepare('SELECT revision FROM rounds WHERE project=? AND submitted IS NOT NULL ORDER BY id DESC').all(project);const newest=revisions.find(x=>!history.some(j=>j.review&&x.revision==='job-'+j.id));if(newest?.revision!==source)fail(409,'已有更新的已提交方案，仅可从最新方案派发')}
  if(parent?.baseline){const newer=db.prepare('SELECT revision FROM rounds WHERE project=? AND id>(SELECT id FROM rounds WHERE project=? AND revision=?) AND submitted IS NOT NULL').all(project,project,parent.baseline);if(newer.some(x=>!history.some(j=>j.review&&x.revision==='job-'+j.id)))fail(409,'原方案已有新版本，请重新核对执行范围')}
  const lines=[],excluded=[],passed=[];
  for(const id of review.ids){
   const item=review.item(id),v=a[id]?.v,note=a[id]?.note||'';
   if(parent&&v==='keep'){passed.push(id);continue}
   if(parent?!['change','no'].includes(v):!['keep','alt'].includes(v)){excluded.push(id);continue}
   const content=parent?item.title:(v==='alt'?item.alternative:item.proposal);
   lines.push({id,text:`[${id}] ${clean(content)}${note?' ｜ 人工批注：'+clean(note):''}`});
  }
  const criteria=lines.map(x=>x.text).join('\n');
  const prompt=(parent?'仅复查以下未通过的验收点，不重做已通过项。':'只分析以下已确认决定。')+'不得扩展范围，逐条说明依据和未验证项。'+(!parent&&review.doc.fixed?'\n固定前提：'+review.doc.fixed:parent?.fixed?'\n固定前提：'+parent.fixed:'');
  return {project,source,kind,lines,criteria,prompt,excluded,passed,baseline:parent?parent.baseline:source,fixed:parent?parent.fixed:review.doc.fixed,previous:parent?.id||null};
 }
 function board(b){
  const p=b.project;if(!valid(p))fail(400,'请输入正确项目 ID');
  if(b.action==='archive'){
   if(!b.confirmed||!Array.isArray(b.files)||!b.files.length||b.files.length>20)fail(400,'请选择 1–20 份材料并确认');
   for(const f of b.files){if(typeof f?.name!=='string'||f.name.length>180||!f.name.trim()||typeof f.text!=='string'||!f.text.trim()||f.text.length>500000)fail(400,'材料名称或大小无效');const old=db.prepare('SELECT content FROM materials WHERE project=? AND name=?').get(p,f.name);if(old&&old.content!==f.text)fail(409,'同名内容不同，请先更名保留旧版');db.prepare('INSERT OR IGNORE INTO materials VALUES(?,?,?,?)').run(p,f.name,f.text,new Date().toISOString())}
   return {ok:true};
  }
  if(b.action==='materials')return {files:docs(p)};
  const rounds=list().filter(x=>x.project===p),history=jobs(p);
  const projects=db.prepare("SELECT project FROM rounds UNION SELECT project FROM spaces UNION SELECT project FROM turns UNION SELECT project FROM materials UNION SELECT json_extract(record,'$.project') FROM jobs ORDER BY 1").all().map(x=>x.project);
  return {projects,rounds,files:docs(p).map(({name,updated})=>({name,updated})),turns:db.prepare('SELECT count(*) AS n FROM turns WHERE project=?').get(p).n,jobs:history.map(j=>({id:j.id,state:j.state,source:j.source,parent:j.parent,start:j.start,review:j.review,issues:j.issues||issues(j)}))};
 }
 return {scope,board,hasPlan:p=>jobs(p).some(j=>j.source)||db.prepare('SELECT revision FROM rounds WHERE project=?').all(p).some(r=>!jobs(p).some(j=>j.review&&'job-'+j.id===r.revision))};
}
