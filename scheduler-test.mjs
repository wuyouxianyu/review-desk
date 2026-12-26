// Verify real SQLite reads while idle, not just the scheduler's own counters.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';
import {delivery} from './delivery.mjs';
const raw=new DatabaseSync(':memory:');
raw.exec(`CREATE TABLE tickets(id TEXT PRIMARY KEY,record TEXT);
 CREATE TABLE jobs(id TEXT PRIMARY KEY,record TEXT);
 CREATE TABLE rounds(id INTEGER PRIMARY KEY,project TEXT,revision TEXT,submitted TEXT);
 BEGIN`);
const put=raw.prepare('INSERT INTO tickets VALUES (?,?)');
for(let i=0;i<10000;i++)put.run('history'+i,JSON.stringify({project:'test',id:'history'+i,state:i%2?'done':'manual',due:i}));
raw.exec('COMMIT');
let reads=0,decoded=0;
const db={exec:sql=>raw.exec(sql),prepare(sql){
 const actual=raw.prepare(sql);
 return new Proxy(actual,{get(s,k){const f=s[k];if(!['get','all','iterate'].includes(k))return typeof f==='function'?f.bind(s):f;
 return (...args)=>{const result=f.apply(s,args);if(/\btickets\b/i.test(sql)&&!sql.startsWith('EXPLAIN')){
   reads++;for(const row of Array.isArray(result)?result:[result])if(row?.record?.includes('history'))decoded++;
  }return result}}});
}};
const plan={project:'test',source:'r1',lines:[{id:'A1'}],prompt:'test',criteria:'item'};
const route=delivery({db,transaction:fn=>fn(),recover(){},notify(){},fail(s,msg){throw Error(msg)},active:()=>null,flow:{scope:()=>plan},engines:['demo'],roots:[],meter:{checkCLI(){}},launch(){throw Error('unexpected launch')}});
route.recover();const before=route.diagnostics();
assert.ok(before.plan.some(s=>s.includes('ticket33_queue')));assert.ok(before.plan.some(s=>s.includes('ticket33_lock')));
assert.equal(before.armed,false);assert.equal(decoded,0);
const start=reads;await wait(1650);
assert.deepEqual(route.diagnostics(),before);assert.equal(reads,start);
console.log('PASS idle: 10,000 terminal tickets, 1.65 s, observed ticket reads',reads-start,'wakeups',route.diagnostics().wakeups-before.wakeups);
const {id}=route({action:'schedule',...plan,limit:0,delay:800,engine:'demo',timeout:10,root:'demo',confirmed:true,allowReview:true});
await wait(10);const q=route.diagnostics();assert.equal(q.armed,true);assert.equal(q.readyReads,1);assert.equal(decoded,0);
const delayed=reads;await wait(1150);assert.equal(reads,delayed);assert.deepEqual(route.diagnostics(),q);
route({action:'cancel',id});await wait(10);assert.equal(route.diagnostics().armed,false);assert.equal(decoded,0);
console.log('PASS delayed: no repeat reads in 1.15 s, cancellation disarmed timer; no terminal rows fetched; SQL plan:',before.plan.join('; '));
raw.close();
