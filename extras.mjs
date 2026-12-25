import {randomUUID,createHash} from 'node:crypto';
import {valid} from './external.mjs';
export function extras({db,fail,lookup}){
 db.exec(`CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY, project TEXT, revision TEXT, item TEXT, name TEXT, digest TEXT, created TEXT, data BLOB, UNIQUE(project,revision,item,digest))`);
 return b=>{
  const {project,revision,item,action}=b;
  if(!valid(project)||!valid(revision))fail(400,'请选择项目和轮次');
  const row=lookup(project,revision);
  if(action==='list')return db.prepare('SELECT id,item,name,digest,created,length(data) AS bytes FROM evidence WHERE project=? AND revision=? ORDER BY created DESC').all(project,revision);
  if(action==='download'){
   const e=db.prepare('SELECT data FROM evidence WHERE id=? AND project=? AND revision=?').get(b.id,project,revision);
   if(!e)fail(404,'附件不存在');return {data:Buffer.from(e.data).toString('base64')};
  }
  if(action!=='attach'||b.confirmed!==true)fail(403,'请确认上传');
  if(row.submitted)fail(409,'已提交轮次禁止追加证据');
  if(!JSON.parse(row.document).batches.some(g=>g.items.some(x=>x.id===item)))fail(400,'审核项不存在');
  if(typeof b.name!=='string'||!/^([^/\\:\x00-\x1f]{1,140})\.(png|jpe?g|webp|txt|log|json|csv|md)$/i.test(b.name)||typeof b.data!=='string')fail(400,'文件名或类型不支持');
  const buf=Buffer.from(b.data,'base64');if(!buf.length||buf.length>5*1024*1024||buf.toString('base64')!==b.data)fail(400,'附件须为非空文件且不超过 5 MiB');
  const digest=createHash('sha256').update(buf).digest('hex');
  const r=db.prepare('INSERT OR IGNORE INTO evidence VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),project,revision,item,b.name,digest,new Date().toISOString(),buf);
  if(!r.changes)fail(409,'该条目已有相同附件');return {digest};
 };
}
