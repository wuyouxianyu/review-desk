import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {knowledge} from './knowledge-store.mjs';

const name='test-'+randomBytes(8).toString('hex'),dir=join(import.meta.dirname,name);
const src=join(dir,'backup.sqlite'),dest=join(dir,'desk.sqlite');
const env={...process.env,DESK34_TEST_DIR:name};delete env.DESK34_PORT;
const kb=['kb32_blobs','kb32_revs','kb32_briefs','kb32_snapshots','kb32_packets'];
function withDb(file,fn){
 const db=new DatabaseSync(file);
 try{return fn(db)}finally{db.close()}
}
function exec(file,sql){withDb(file,db=>db.exec(sql))}
function init(db){
 db.exec(`CREATE TABLE rounds(id,project,revision,document,draft,migration,version,created,updated,submitted,snapshot);
 CREATE TABLE spaces(project,rules,version);
 CREATE TABLE turns(seq INTEGER PRIMARY KEY,project,record);
 CREATE TABLE materials(project,name,content,updated);
 CREATE TABLE jobs(id TEXT PRIMARY KEY,record);
 CREATE TABLE tickets(id TEXT PRIMARY KEY,record);
 CREATE TABLE evidence(id,project,revision,item,name,digest,created,data);
 CREATE TABLE profiles(secret);CREATE TABLE suppliers(secret);CREATE TABLE rates31(rate);
 CREATE TABLE limits31(project,cap,maxOutput,version);
 CREATE TABLE usage31(id,project,mode,supplier,provider,model,protocol,start,ms,state,input,output,total,inRate,outRate,reserved,reconciled,estimate,outputCap);
 CREATE TABLE dag33_empty(id);CREATE TABLE "dag33_future""table"(id);`);
 knowledge({db});
}
function run(apply,error){
 const before=readFileSync(src),target=readFileSync(dest),files=readdirSync(dir);
 const r=spawnSync(process.execPath,['migrate.mjs',src,...(apply?['--apply']:[])],{cwd:import.meta.dirname,env,encoding:'utf8'});
 assert.deepEqual(readFileSync(src),before);
 assert.equal(r.status,error?1:0,r.stderr);
 if(error)assert.match(r.stderr,error);
 if(!apply||error){assert.deepEqual(readFileSync(dest),target);assert.deepEqual(readdirSync(dir),files)}
}
mkdirSync(dir);
try{
 for(const file of [src,dest])withDb(file,init);
 exec(src,`INSERT INTO kb32_blobs VALUES('p','h','正文');
 INSERT INTO kb32_revs VALUES('p','doc',3,'d','now','[{"part":"b","hash":"h"}]');
 INSERT INTO kb32_briefs VALUES('p','b',2,'摘要','now');
 INSERT INTO kb32_snapshots VALUES(17,'p','now','{"packetDigest":"k"}'),(91,'p','later','{"packetDigest":"k"}');
 INSERT INTO kb32_packets VALUES('p','k','{"text":"正文"}');
 INSERT INTO turns VALUES(29,'p','{}');
 INSERT INTO jobs VALUES('j','{"id":"j","project":"p","state":"done","review":"old"}');
 INSERT INTO tickets VALUES('t','{"id":"t","project":"p","state":"queued","jobs":["j"],"review":"old"}');
 INSERT INTO evidence VALUES('e','p','r','i','img','hash','now',X'00FF01');
 INSERT INTO profiles VALUES('token');INSERT INTO suppliers VALUES('secret');INSERT INTO rates31 VALUES(7);
 INSERT INTO limits31 VALUES('p',0,512,2);
 INSERT INTO usage31 VALUES('u','p','chat','s','a','m','api','now',10,'done',8,4,12,2,3,0,1,0,512);`);
 for(const file of [src,dest]){
  exec(file,'INSERT INTO "dag33_future""table" VALUES(1)');
  for(const apply of [false,true])run(apply,file===src?/源库包含 DAG/:/目标库包含 DAG/);
  exec(file,'DELETE FROM "dag33_future""table"');
 }
 exec(dest,"INSERT INTO kb32_packets VALUES('p','d','{}')");run(true,/拒绝覆盖/);exec(dest,'DELETE FROM kb32_packets');
 run(false);run(true);
 const backups=readdirSync(dir).filter(f=>f.startsWith('desk.sqlite.before-'));
 assert.equal(backups.length,1);
 withDb(join(dir,backups[0]),db=>assert.equal(db.prepare('SELECT * FROM tickets').get(),undefined));
 withDb(src,old=>withDb(dest,db=>{
  for(const table of [...kb,'turns','limits31','usage31','evidence']){
   const sql=`SELECT * FROM ${table} ORDER BY rowid`;
   assert.deepEqual(db.prepare(sql).all(),old.prepare(sql).all());
  }
  for(const table of ['profiles','suppliers','rates31'])assert.equal(db.prepare(`SELECT * FROM ${table}`).get(),undefined);
  const ticket=JSON.parse(db.prepare('SELECT record FROM tickets').get().record);
  assert.equal(ticket.state,'halted');assert.match(ticket.note,/授权已失效/);
  assert.equal(ticket.review,'http://127.0.0.1:17334/#p/job-j');
  assert.equal(JSON.parse(db.prepare('SELECT record FROM jobs').get().record).review,ticket.review);
 }));
 run(true,/拒绝覆盖/);
 rmSync(dest);withDb(dest,init);
 exec(src,'DROP TABLE kb32_packets');run(true,/知识表不完整/);
 for(const table of kb.slice(0,-1))exec(src,`DROP TABLE ${table}`);
 run(false);run(true);
 withDb(dest,db=>assert.equal(db.prepare('SELECT total FROM usage31').get().total,12));
 rmSync(dest);withDb(dest,init);
 exec(src,'DROP TABLE usage31');run(true,/账本不完整/);
 exec(src,'DROP TABLE limits31;DROP TABLE rates31;DROP TABLE tickets;DROP TABLE jobs;DROP TABLE evidence');
 run(true);
 withDb(dest,db=>assert.equal(db.prepare('SELECT seq FROM turns').get().seq,29));
}finally{rmSync(dir,{recursive:true,force:true})}
console.log('PASS: offline 3.2 and legacy migration, DAG guards, backup, permissions and isolation');
