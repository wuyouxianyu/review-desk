import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {rmSync,readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex'),base='http://127.0.0.1:19340';let proc;
async function start(){proc=spawn(process.execPath,['server.mjs'],{stdio:['ignore','pipe','inherit'],env:{...process.env,DESK33_TEST_DIR:dir,DESK33_PORT:'19340'}});await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{if(!proc.killed)throw Error('server exit')})])}
async function stop(){if(proc.exitCode===null&&!proc.killed){proc.kill();await once(proc,'exit')}}
async function api(path,body,status=200){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:base,'x-review-desk':'1','Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data}
const task=(action,data={},status)=>api('/internal/tasks',{action,...data},status);
async function vote(project,revision,votes,missing=false){const url='/api/rounds/'+project+'/'+revision;const {answers,version}=await api(url);for(const [id,v] of Object.entries(votes))answers.entries[id]={v,note:v==='change'?'请核实第二项':''};await api(url+'/draft',{version,answers});if(missing){await api(url+'/submit',{version:version+1},409);await api('/internal/desk',{project,revision,item:'C1',action:'attach',confirmed:true,name:'check.log',data:Buffer.from('test fixture').toString('base64')})}await api(url+'/submit',{version:version+1})}
async function spec(project){const doc=JSON.parse(readFileSync('example.json','utf8'));doc.project=project;await api('/api/rounds',{document:doc});await vote(project,'r1',{A1:'keep',A2:'alt'});return {...await task('scope',{project,source:'r1'}),engine:'demo',root:'demo',limit:1,delay:0,timeout:10,confirmed:true,allowReview:true,allowRework:true}}
async function until(id,state,count){for(let i=0;i<90;i++){const t=(await task('tickets')).tickets.find(x=>x.id===id);if(t.state===state&&t.jobs.length===count)return t;await wait(200)}throw Error('timeout '+state+': '+JSON.stringify(await task('tickets')))}
try{
 await start();const a=await spec('first'),b=await spec('second');await task('schedule',{...a,allowRework:false},403);await task('schedule',{...a,limit:3},400);await task('schedule',{...a,criteria:'fake'},409);
 const {id}=await task('schedule',a);await task('schedule',a,409);const second=await task('schedule',b);const j=await until(id,'review',1);const first=await task('get',{id:j.jobs[0]});await vote(a.project,'job-'+first.id,{C1:'keep',C2:'change'},true);
 const next=await until(second.id,'review',1);const secondJob=await task('get',{id:next.jobs[0]});assert.ok(secondJob.start>=first.end);await task('cancel',{id:second.id});await until(second.id,'cancelled',1);
 const re=await until(id,'review',2);const job=await task('get',{id:re.jobs[1]});assert.deepEqual(job.scopeIds,['C2']);await vote(a.project,'job-'+job.id,{C2:'no'});await until(id,'manual',2);
 const metrics=await api('/internal/insights',{action:'report',project:'first'});
 const s=metrics.efficiency.summary;
 assert.deepEqual([s.total,s.finished,s.reworks,s.firstReviewed,s.firstPassed,s.accepted,s.waiting],[2,2,1,1,0,0,0]);
 assert.ok(s.avgMs>0);assert.equal(metrics.records.length,0);
 const c=await spec('pending');const later=await task('schedule',{...c,delay:600});await until(later.id,'queued',0);await stop();await start();await until(later.id,'halted',0);console.log('PASS V3: authorization, serial queue, evidence gate, inherited evidence, scoped rework, cap, revoke, restart');
}finally{await stop();rmSync(dir,{recursive:true,force:true})}
