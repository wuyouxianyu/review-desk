// Run only against a trusted, stopped Review Desk backup. No credentials or provider settings.
import {DatabaseSync,backup} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {realpathSync} from 'node:fs';
import {createReview} from './core.mjs';
import {valid} from './external.mjs';
import assert from 'node:assert/strict';
const [input,flag]=process.argv.slice(2);
if(!input||(flag&&flag!=='--apply'))throw Error('node migrate.mjs 旧版备份.sqlite [--apply]');
const test=process.env.DESK30_TEST_DIR||'';if(test&&!/^test-[a-f0-9]{16}$/.test(test))throw Error('测试目录无效');
const dest=fileURLToPath(new URL(`./${test||'data'}/desk.sqlite`,import.meta.url));
if(realpathSync(input)===realpathSync(dest))throw Error('源与目标不能相同');
const from=new DatabaseSync(input,{readOnly:true}),to=new DatabaseSync(dest,{readOnly:!flag});
const tables={rounds:'id,project,revision,document,draft,migration,version,created,updated,submitted,snapshot',spaces:'project,rules,version',turns:'seq,project,record',materials:'project,name,content,updated',jobs:'id,record'};
const rows={};
try{
 from.exec('PRAGMA trusted_schema=OFF;BEGIN');
 assert.equal(from.prepare('PRAGMA quick_check').get().quick_check,'ok');
 if(from.prepare("SELECT 1 FROM sqlite_master WHERE name='tickets'").get())throw Error('仅接受 2.x 备份库');
 tables.evidence='id,project,revision,item,name,digest,created,data';
 for(const [name,cols] of Object.entries(tables)){
  const has=from.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  if(!has&&name==='rounds')throw Error('不是审核库');
  rows[name]=has?from.prepare(`SELECT ${cols} FROM ${name} ORDER BY rowid`).all():[];
  console.log(name,rows[name].length);
 }
 for(const r of rows.rounds){const review=createReview(JSON.parse(r.document));if(r.project!==review.doc.project||r.revision!==review.doc.revision||!!r.submitted!==!!r.snapshot)throw Error('轮次不匹配');review.validate(JSON.parse(r.draft));if(r.snapshot)review.validate(JSON.parse(r.snapshot))}
 for(const r of rows.jobs){const job=JSON.parse(r.record);if(!valid(job.project)||!valid(job.id)||job.id!==r.id||['running','stopping'].includes(job.state))throw Error('旧任务未停止或格式错误');if(job.review)job.review=`http://127.0.0.1:${Number(process.env.DESK30_PORT||17330)}/#${job.project}/job-${job.id}`;r.record=JSON.stringify(job)}
 function empty(){for(const name of [...Object.keys(tables),'tickets'])if(to.prepare(`SELECT 1 FROM ${name} LIMIT 1`).get())throw Error('目标库包含业务记录，已拒绝覆盖或混合');}
 empty();
 if(flag){const file=dest+'.before-'+Date.now();await backup(to,file);console.log('已备份目标库',file);to.exec('BEGIN IMMEDIATE');empty();
  for(const [name,cols] of Object.entries(tables)){const fields=cols.split(',');const put=to.prepare(`INSERT INTO ${name} (${cols}) VALUES (${fields.map(()=>'?')})`);for(const row of rows[name])put.run(...fields.map(k=>row[k]));if(to.prepare(`SELECT count(*) AS n FROM ${name}`).get().n!==rows[name].length)throw Error('记录数核验失败')}
  to.exec('COMMIT');console.log('迁移完成，未导入模型和凭据');
 }else console.log('预检完成，未写入。确认后加 --apply 执行');
}finally{from.close();to.close()}
