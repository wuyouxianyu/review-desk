import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {rmSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex'),base='http://127.0.0.1:19361';let proc;
async function start(){proc=spawn(process.execPath,['server.mjs'],{stdio:['ignore','pipe','inherit'],env:{...process.env,DESK34_TEST_DIR:dir,DESK34_PORT:'19361'}});await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(([code])=>{if(code)throw Error('server exit')})])}
async function stop(){if(proc.exitCode===null&&!proc.killed){proc.kill();await once(proc,'exit')}}
async function api(path,body,status=200){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:base,'x-review-desk':'1','Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,480));return data}
const task=(action,data={},status)=>api('/internal/tasks',{action,...data},status);
const board=project=>task('graphBoard',{project});
async function submit(p,revision,votes,evidence=false){
 const path=`/api/rounds/${p}/${revision}`;
 const {answers,version}=await api(path);
 for(const [id,v] of Object.entries(votes))answers.entries[id]={v,note:v==='change'?'请补充本项证明':''};
 await api(path+'/draft',{version,answers});
 if(evidence){
  await api(path+'/submit',{version:version+1},409);
  await api('/internal/desk',{project:p,revision,action:'attach',confirmed:true,item:'C1',name:'proof.txt',data:'ZXZpZGVuY2U='});
 }
 await api(path+'/submit',{version:version+1});
}
async function source(p,revision='r1',votes={A1:'keep',A2:'alt',B1:'keep',B2:'keep'}){
 const doc=JSON.parse(readFileSync('example.json','utf8'));doc.project=p;doc.revision=revision;
 await api('/api/rounds',{document:doc});await submit(p,revision,votes);
}
async function spec(project,deps={},resources={},votes){
 await source(project,'r1',votes);const {plan}=await board(project);assert.ok(plan);
 const nodes=plan.lines.map(({id})=>({id,needs:deps[id]||[],resource:resources[id]||''}));
 return {project,source:plan.source,prompt:plan.prompt,criteria:plan.criteria,engine:'demo',root:'demo',limit:0,delay:0,timeout:10,nodes};
}
async function schedule(b){
 const {fingerprint}=await task('graphPreview',b);
 return task('graphSchedule',{...b,fingerprint,confirmed:true,allowReview:true,allowRework:b.limit>0});
}
async function nodes(p){return Object.fromEntries((await board(p)).graphs[0].nodes.map(n=>[n.id,n]))}
async function until(p,conditions){
 let m;for(let i=0;i<150;i++){m=await nodes(p);if(Object.keys(conditions).every(id=>m[id].state===conditions[id]))return m;await wait(100)}
 throw Error(p+' '+JSON.stringify(m));
}
const accept=(p,n,v='keep')=>submit(p,'job-'+n.jobs.at(-1),{C1:v},v==='keep');
try{
 await start();
 const b=await spec('diamond',{A2:['A1'],B1:['A1'],B2:['A2','B1']});
 const n=b.nodes;const preview=await task('graphPreview',b);
 assert.deepEqual(preview.layers,[['A1'],['A2','B1'],['B2']]);assert.equal((await board('diamond')).graphs.length,0);
 for(const needs of [['B2'],['A1'],['missing'],['A2','A2']])await task('graphPreview',{...b,nodes:[{...n[0],needs},...n.slice(1)]},400);
 await task('graphPreview',{...b,nodes:[n[0],n[0],...n.slice(2)]},400);
 await task('graphPreview',{...b,criteria:b.criteria+' fake'},409);
 await task('graphSchedule',{...b,fingerprint:preview.fingerprint},403);
 await task('graphSchedule',{...b,fingerprint:preview.fingerprint,confirmed:true,allowReview:true,delay:3},409);
 await task('graphSchedule',{...b,fingerprint:preview.fingerprint,confirmed:true,allowReview:true,limit:1},403);
 await schedule(b);await task('graphPreview',b,409);await task('start',{...b,confirmed:true},409);
 let m=await until('diamond',{A1:'review',A2:'waiting',B1:'waiting',B2:'waiting'});
 assert.deepEqual(m.B1.jobs,[]);const job=await task('get',{id:m.A1.jobs[0]});assert.deepEqual(job.scopeIds,['A1']);assert.doesNotMatch(job.criteria,/\[B1\]|\[A2\]/);
 await accept('diamond',m.A1);m=await until('diamond',{A2:'review',B1:'review',B2:'waiting'});
 const ja=await task('get',{id:m.A2.jobs[0]}),jb=await task('get',{id:m.B1.jobs[0]});
 assert.ok(ja.end<=jb.start);assert.match(ja.criteria,/绕行花市/);assert.doesNotMatch(ja.criteria,/走东岸/);
 await accept('diamond',m.B1);m=await until('diamond',{B1:'done',B2:'waiting'});assert.equal(m.B2.jobs.length,0);
 await accept('diamond',m.A2);m=await until('diamond',{B2:'review'});await accept('diamond',m.B2);m=await until('diamond',{B2:'done'});
 assert.ok(Object.values(m).every(t=>t.state==='done'&&t.jobs.length===1));await task('schedule',{...b,confirmed:true,allowReview:true},409);
 console.log('PASS diamond: explicit scope and authorization, no cycles, no bypass, evidence, join, single execution slot');
 const a=await spec('alpha',{B1:['A1'],B2:['B1']},{A1:'BUILD',A2:'build'});const c=await task('graphPreview',a);assert.equal(c.conflicts.length,1);await schedule(a);
 m=await until('alpha',{A1:'review',A2:'queued'});assert.match(m.A2.note,/等待资源/);
 const second=await spec('beta',{}, {A1:'build'}, {A1:'keep',A2:'keep',B1:'later',B2:'no'});
 assert.equal(second.nodes.length,2);assert.ok((await task('graphPreview',second)).conflicts.length);
 const other=await schedule(second);const beta=await until('beta',{A1:'queued',A2:'review'});assert.equal(beta.A1.jobs.length,0);
 await accept('alpha',m.A1,'no');m=await until('alpha',{A1:'manual',B1:'blocked',B2:'blocked',A2:'review'});
 assert.deepEqual(m.B2.jobs,[]);await task('cancel',{id:m.A2.ticket});await until('beta',{A1:'running'});
 await task('graphCancel',{id:other.id},403);await task('graphCancel',{id:other.id,confirmed:true});
 const after=await until('beta',{A1:'cancelled',A2:'cancelled'});assert.equal((await board('beta')).locks.length,0);
 await task('retry',{id:after.A1.jobs[0],confirmed:true},409);
 console.log('PASS locks: cross-project contention, skip locked head, release on cancellation, transitive failure, unaffected branch');
 const f=await spec('failure',{A2:['A1'],B1:['A2']},{A1:'device'},{A1:'keep',A2:'keep',B1:'keep'});await schedule({...f,timeout:1});
 m=await until('failure',{A1:'halted',A2:'blocked',B1:'blocked'});assert.equal((await task('get',{id:m.A1.jobs[0]})).state,'timeout');assert.equal((await board('failure')).locks.length,0);
 const r=await spec('rework',{A2:['A1']},{A1:'fixture'},{A1:'keep',A2:'keep'});await schedule({...r,limit:1});
 m=await until('rework',{A1:'review'});await accept('rework',m.A1,'change');m=await until('rework',{A1:'queued',A2:'waiting'});
 assert.equal((await board('rework')).locks[0].item,'A1');m=await until('rework',{A1:'review',A2:'waiting'});assert.equal(m.A1.jobs.length,2);
 const retry=await task('get',{id:m.A1.jobs[1]});assert.equal(retry.kind,'rework');assert.deepEqual(retry.scopeIds,['C1']);await accept('rework',m.A1);
 m=await until('rework',{A2:'running'});await task('cancel',{id:m.A2.ticket});
 console.log('PASS timeout and rework: release only after final decision; no false success');
 const delayed=await spec('delay',{B2:['A1']});await schedule({...delayed,delay:600});await source('delay','r2');
 m=await nodes('delay');assert.ok(Object.values(m).every(x=>['halted','blocked'].includes(x.state)&&x.jobs.length===0));
 const later=await spec('restart',{B1:['A1']});await schedule({...later,delay:600});await stop();await start();
 const stopped=await nodes('restart');assert.ok(Object.values(stopped).every(x=>x.state==='halted'&&!x.jobs.length));assert.equal((await board('restart')).stats.armed,false);
 console.log('PASS newer baseline invalidates delayed work; restart preserves history without restoring grants');
}finally{await stop();rmSync(dir,{recursive:true,force:true})}
