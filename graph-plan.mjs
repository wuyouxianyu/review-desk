import {createHash} from 'node:crypto';
import {valid} from './external.mjs';

// Dependencies are explicit execution constraints. The undirected `related`
// links on a proposal describe review context, NOT authorization or ordering.
export function topology(lines,nodes,fail){
  if(!Array.isArray(nodes)||!lines.length||nodes.length!==lines.length||nodes.length>300)fail(400,'请为每个已确认决定配置一个节点（1–300 项）');
  const ids=new Set(lines.map(x=>x.id)),index=new Map();
  for(const n of nodes){
    if(!n||!ids.has(n.id)||index.has(n.id))fail(400,'节点重复或不属于本次确认范围');
    if(!Array.isArray(n.needs)||n.needs.length>=nodes.length+1||new Set(n.needs).size!==n.needs.length||n.needs.some(x=>!ids.has(x)||x===n.id))fail(400,'前置任务不能缺失、重复或指向自身');
    if(n.resource!=null&&typeof n.resource!=='string')fail(400,'资源名格式不正确');
    const resource=(n.resource??'').normalize('NFKC').trim().toLowerCase();
    if(!/^[\p{Script=Han}a-z0-9_.-]{0,48}$/u.test(resource))fail(400,'资源名仅允许中文、英文字母、数字、点、下划线和连字符，最多 48 字');
    index.set(n.id,{needs:[...n.needs].sort(),resource});
  }
  const ordered=lines.map(({id,text})=>({id,text,...index.get(id)}));
  const layers=[],done=new Set();
  while(done.size<ordered.length){
    const batch=ordered.filter(n=>!done.has(n.id)&&n.needs.every(x=>done.has(x))).map(n=>n.id);
    if(!batch.length)fail(400,'发现循环依赖，请检查：'+ordered.filter(x=>!done.has(x.id)).map(n=>n.id).join('、'));
    layers.push(batch);for(const id of batch)done.add(id);
  }
  return {ordered,layers};
}
export function planner({db,flow,fail,settings,liveProject,locks}){
  const latest=db.prepare(`SELECT revision FROM rounds r WHERE r.project=? AND r.submitted IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=substr(r.revision,5) AND r.revision='job-'||j.id AND json_extract(j.record,'$.project')=r.project AND json_extract(j.record,'$.review') IS NOT NULL)
    ORDER BY r.id DESC LIMIT 1`);
  function available(project){
    if(typeof project!=='string'||!valid(project))fail(400,'项目 ID 不正确');
    if(liveProject(project))fail(409,'本项目已有活动计划，请先处理或撤销');
    const row=latest.get(project);
    if(!row)fail(409,'请先在审核档案提交一份方案');
    if(db.prepare('SELECT 1 FROM dag33_plans WHERE project=? AND source=?').get(project,row.revision))fail(409,'此版本已编排。若要重新授权，请提交新的方案版本');
    const plan=flow.scope(project,row.revision);
    if(plan.kind!=='plan'||!plan.lines.length)fail(409,'此轮没有可派发的确认项');
    return plan;
  }
  function preview(b){
    const {project,source,engine,root,timeout,limit,delay,prompt,criteria}=b;
    const scope=available(project);
    if(source!==scope.source||scope.criteria!==criteria||scope.prompt!==prompt)fail(409,'方案已变化，请重新核对授权范围');
    settings(b);
    const {ordered,layers}=topology(scope.lines,b.nodes,fail);
    const conflicts=[],byResource=new Map();
    for(const x of ordered)if(x.resource){
      if(!byResource.has(x.resource))byResource.set(x.resource,[]);
      byResource.get(x.resource).push(x.id);
    }
    for(const [key,ids] of byResource)if(ids.length>1)conflicts.push(`${ids.join('、')} 共用 ${key}，需等持有者验收结束或终止`);
    for(const lock of locks())if(byResource.has(lock.resource))conflicts.push(`${lock.resource} 正由 ${lock.project} / ${lock.item} 持有，释放后自动排队`);
    const fingerprint=createHash('sha256').update(JSON.stringify([project,source,engine,root,timeout,limit,delay,prompt,criteria,ordered])).digest('hex');
    return {fingerprint,conflicts,layers,ordered};
  }
  return {available,preview};
}
