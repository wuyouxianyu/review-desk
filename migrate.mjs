// Run only against a trusted, stopped Review Desk backup. No credentials or provider settings.
import {DatabaseSync,backup} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {realpathSync} from 'node:fs';
import {createReview} from './core.mjs';
import {valid} from './external.mjs';
import assert from 'node:assert/strict';
const [input,flag]=process.argv.slice(2);
if(!input||(flag&&flag!=='--apply'))throw Error('node migrate.mjs 旧版备份.sqlite [--apply]');
const test=process.env.DESK34_TEST_DIR||'';if(test&&!/^test-[a-f0-9]{16}$/.test(test))throw Error('测试目录无效');
const dest=fileURLToPath(new URL(`./${test||'data'}/desk.sqlite`,import.meta.url));
if(realpathSync(input)===realpathSync(dest))throw Error('源与目标不能相同');
const from=new DatabaseSync(input,{readOnly:true}),to=new DatabaseSync(dest,{readOnly:!flag});
const tables={rounds:'id,project,revision,document,draft,migration,version,created,updated,submitted,snapshot',spaces:'project,rules,version',turns:'seq,project,record',materials:'project,name,content,updated',jobs:'id,record'};
const knowledge={
 kb32_blobs:'project,hash,body',
 kb32_revs:'project,name,version,digest,created,parts',
 kb32_briefs:'project,part,revision,body,created',
 kb32_snapshots:'seq,project,created,manifest',
 kb32_packets:'project,digest,body'
};
function prefixed(db,prefix){return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND lower(name) GLOB ?").all(prefix+'*').map(r=>r.name)}
function checkDag(db,side){
 for(const name of prefixed(db,'intent34_')){
  if(db.prepare(`SELECT 1 FROM "${name.replaceAll('"','""')}" LIMIT 1`).get())throw Error(`${side}库包含意图记录，无法使用旧版迁移工具`);
 }
 for(const name of prefixed(db,'dag33_')){
  if(db.prepare(`SELECT 1 FROM "${name.replaceAll('"','""')}" LIMIT 1`).get())throw Error(`${side}库包含 DAG 记录，已拒绝覆盖或混合`);
 }
}
const rows={};
try{
 from.exec('PRAGMA trusted_schema=OFF;BEGIN');
 assert.equal(from.prepare('PRAGMA quick_check').get().quick_check,'ok');
 checkDag(from,'源');
 const kb=prefixed(from,'kb32_');
 if(kb.length&&(kb.length!==Object.keys(knowledge).length||!kb.every(name=>Object.hasOwn(knowledge,name))))throw Error('3.2 知识表不完整或包含未知表');
 Object.assign(tables,knowledge);
 const ledger=from.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('limits31','rates31','usage31')").get().n;
 if(ledger!==0&&ledger!==3)throw Error('3.1 账本不完整');
 tables.limits31='project,cap,maxOutput,version';
 tables.usage31='id,project,mode,supplier,provider,model,protocol,start,ms,state,input,output,total,inRate,outRate,reserved,reconciled,estimate,outputCap';
 tables.tickets='id,record';
 tables.evidence='id,project,revision,item,name,digest,created,data';
 for(const [name,cols] of Object.entries(tables)){
  const has=from.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  if(!has&&name==='rounds')throw Error('不是审核库');
  rows[name]=has?from.prepare(`SELECT ${cols} FROM ${name} ORDER BY rowid`).all():[];
  console.log(name,rows[name].length);
 }
 for(const r of rows.rounds){const review=createReview(JSON.parse(r.document));if(r.project!==review.doc.project||r.revision!==review.doc.revision||!!r.submitted!==!!r.snapshot)throw Error('轮次不匹配');review.validate(JSON.parse(r.draft));if(r.snapshot)review.validate(JSON.parse(r.snapshot))}
 for(const r of rows.jobs){const job=JSON.parse(r.record);if(!valid(job.project)||!valid(job.id)||job.id!==r.id||['running','stopping'].includes(job.state))throw Error('旧任务未停止或格式错误');if(job.review)job.review=`http://127.0.0.1:${Number(process.env.DESK34_PORT||17334)}/#${job.project}/job-${job.id}`;r.record=JSON.stringify(job)}
 for(const r of rows.limits31)if(!valid(r.project)||r.cap!==null&&r.cap<0||r.maxOutput!==null&&r.maxOutput<1)throw Error('预算无效');
 for(const r of rows.usage31)if(!valid(r.project)||r.reserved!==0||r.state==='running')throw Error('旧账本仍有在途请求，请先停止并结算');
 const jobs=new Map(rows.jobs.map(r=>[r.id,JSON.parse(r.record)]));
 for(const r of rows.tickets){
  const t=JSON.parse(r.record);
  if(!valid(t.id)||r.id!==t.id||!valid(t.project)||!Array.isArray(t.jobs)||!t.jobs.every(id=>jobs.get(id)?.project===t.project))throw Error('工单与任务不匹配');
  if(t.review)t.review=jobs.get(t.jobs.at(-1))?.review??null;
  if(!['done','cancelled','manual','halted'].includes(t.state)){
   t.state='halted';t.note='从旧库导入，历史授权已失效，请人工确认';
  }
  r.record=JSON.stringify(t);
 }
 function empty(){
  checkDag(to,'目标');
  for(const name of [...Object.keys(tables),'rates31','profiles','suppliers'])if(to.prepare(`SELECT 1 FROM ${name} LIMIT 1`).get())throw Error('目标库包含业务记录，已拒绝覆盖或混合');
 }
 empty();
 if(flag){const file=dest+'.before-'+Date.now();await backup(to,file);console.log('已备份目标库',file);to.exec('BEGIN IMMEDIATE');empty();
  for(const [name,cols] of Object.entries(tables)){const fields=cols.split(',');const put=to.prepare(`INSERT INTO ${name} (${cols}) VALUES (${fields.map(()=>'?')})`);for(const row of rows[name])put.run(...fields.map(k=>row[k]));if(to.prepare(`SELECT count(*) AS n FROM ${name}`).get().n!==rows[name].length)throw Error('记录数核验失败')}
  to.exec('COMMIT');console.log('迁移完成，未导入模型和凭据');
 }else console.log('预检完成，未写入。确认后加 --apply 执行');
}finally{from.close();to.close()}
