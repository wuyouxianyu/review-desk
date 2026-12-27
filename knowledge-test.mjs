// Real loopback requests and isolated SQLite; no model account required.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFileSync,rmSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {splitBlocks} from './knowledge-store.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
for(const s of ['X\r\n\r\nY','\n# 章节\n\n'+'汉'.repeat(1799)+'🌱'.repeat(2001),' A\n\n\nB\n','a'.repeat(1799)+'\r\nz']){
  const b=splitBlocks(s);assert.equal(b.map(x=>x.text).join(''),s);assert.ok(b.every(x=>x.text.length<=1800&&x.text.isWellFormed()));
}
const dirs=[0,1].map(()=>'test-'+randomBytes(8).toString('hex'));
for(const d of dirs)mkdirSync(d);
const env={...process.env,DESK34_PORT:'19352',DESK34_TEST_DIR:dirs[0]};
const origin='http://127.0.0.1:19352',project='lab',bodies=[];
const model=createServer(async(req,res)=>{
  let raw='';req.setEncoding('utf8');for await(const part of req)raw+=part;
  const body=JSON.parse(raw);bodies.push(body);
  const usage={input_tokens:27,output_tokens:5,total_tokens:32};
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(body.input?{output_text:'local',status:'completed',usage}:{choices:[{message:{content:'local'},finish_reason:'stop'}],usage}));
});
let server;
async function start(){
  server=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','inherit']});
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([code])=>{if(code)throw Error('service failed')})]);
}
async function stop(){if(server?.exitCode===null&&!server.killed){server.kill();await once(server,'exit')}}
async function post(path,body,expected=200){
  const res=await fetch(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json','X-Review-Desk':'1'},body:JSON.stringify(body)});
  const txt=await res.text();assert.equal(res.status,expected,txt.slice(-340));return JSON.parse(txt.trim().split('\n').at(-1));
}
const kb=(action,args={},status=200)=>post('/internal/knowledge',{project,action,...args},status);
const task=(action,args={})=>post('/internal/tasks',{project,action,...args});
const ai=(action,args={},status=200)=>post('/api/ai/'+action,{project,...args},status);
const ref={kind:'file',name:'发布清单.md'};
const read=()=>kb('read',ref);
const save=(version,text,status)=>kb('save',{...ref,text,version,confirmed:true},status);
const select=d=>({kind:d.kind,name:d.name,digest:d.digest,version:d.version});
const preview=(d,mode='compact',parts=null)=>kb('preview',{mode,sources:[{...select(d),parts}]});
const confirm=x=>({...x.manifest,confirmed:true});
const summarize=(d,i,summary,code=200)=>kb('brief',{name:d.name,version:d.version,part:d.blocks[i].part,revision:d.blocks[i].revision,hash:d.blocks[i].hash,confirmed:true,summary},code);
const sent=()=>{const m=bodies.at(-1);return JSON.parse((m.input||m.messages).at(-1).content).context.knowledge};
const source='# 发布要求\n'+('发布前核验日志和回归测试，不允许自动发布。'.repeat(32))+'\n\n';
try{
  model.listen(0,'127.0.0.1');await once(model,'listening');await start();
  await post('/internal/knowledge',undefined,404);
  await kb('catalog',{project:'../bad'},400);
  await task('archive',{files:[{name:'旧档.txt',text:'已归档的项目资料'}],confirmed:true});
  assert.equal((await kb('catalog')).docs.length,1);assert.equal((await kb('search',{query:'已归档'})).hits.length,1);
  const first=source+'第一版只看本地预览，需要保留可复用摘要。';
  await save(0,first);assert.equal((await save(1,first)).changed,false);await save(0,'冲突',409);
  const v1=await read();assert.equal(v1.blocks.length,2);
  await summarize(v1,0,'只验收，不发布。');await summarize(v1,0,'旧草稿',409);await summarize(v1,1,'本地预览。');
  const old=await preview(await read());assert.equal(old.manifest.summaries,2);
  await save(1,source+'第二版需要离线交付。');const v2=await read();
  assert.deepEqual(v2.blocks.map(b=>b.reused),[true,false]);assert.equal(v2.blocks[1].summary,'');assert.equal(v2.blocks[0].summary,'只验收，不发布。');
  assert.equal((await kb('read',{...ref,version:1})).blocks.map(b=>b.text).join(''),first);
  await summarize(v1,1,'过期',409);assert.equal((await kb('search',{query:'本地预览'})).hits.length,0);
  await kb('read',{...ref,project:'other'},404);assert.deepEqual((await kb('catalog',{project:'other'})).docs,[]);
  const other=await kb('save',{project:'other',...ref,version:0,text:source+'第二版需要离线交付。',confirmed:true});assert.equal(other.version,1);
  assert.ok((await kb('read',{...ref,project:'other'})).blocks.every(x=>!x.summary));
  const compact=await preview(v2),full=await preview(v2,'full');
  assert.equal(compact.manifest.summaries,1);assert.equal(full.manifest.summaries,0);
  const single=await preview(v2,'compact',[v2.blocks[1].part]);assert.equal(single.packet[0].blocks.length,1);
  await kb('preview',{mode:'full',sources:[{...select(v2),parts:['nonexistent']}]},409);
  await kb('preview',{mode:'full',sources:[select(v2),select(v2)]},400);
  const provider=await ai('provider',{base:`http://127.0.0.1:${model.address().port}/v1`,name:'offline',key:''});
  const supplier={supplier:provider.id,providerStamp:provider.stamp};
  for(const protocol of ['chat','responses'])await ai('save',{...supplier,model:'fixture',protocol});
  const [chat,resp]=(await ai('state')).profiles;
  const run=(x,status=200,profile=chat,extra={})=>ai('run',{...supplier,id:profile.id,stamp:profile.stamp,mode:'chat',prompt:'检查发布范围',files:[],version:0,knowledge:x,...extra},status);
  await run(confirm(old),409);await run({...confirm(compact),confirmed:false},400);await run({...confirm(compact),token:'invalid'},409);
  await run(confirm(compact),400,chat,{files:[{name:ref.name,text:first}]});
  await run(confirm(compact),409,chat,{project:'other'});
  assert.equal(bodies.length,0);assert.equal((await post('/internal/insights',{project,action:'report'})).records.length,0);
  await run(confirm(full));assert.deepEqual(sent(),full.packet);const rawBytes=Buffer.byteLength(JSON.stringify(sent()));
  await run(confirm(compact));assert.deepEqual(sent(),compact.packet);const bytes=Buffer.byteLength(JSON.stringify(sent()));
  assert.ok(bytes<rawBytes);assert.equal(rawBytes-bytes,compact.manifest.avoidedBytes);
  assert.equal(sent()[0].blocks[0].summary,'只验收，不发布。');assert.equal(sent()[0].blocks[1].text,'第二版需要离线交付。');
  assert.ok(!JSON.stringify(bodies.at(-1)).includes('发布前核验日志'));
  const allBytes=b=>Buffer.byteLength(JSON.stringify(b));assert.ok(allBytes(bodies[1])<allBytes(bodies[0]));
  console.log(`PASS actual local HTTP request: full ${allBytes(bodies[0])} B -> compact ${allBytes(bodies[1])} B; knowledge JSON ${rawBytes} B -> ${bytes} B`);
  await run(confirm(single),200,resp);assert.deepEqual(sent(),single.packet);
  const earlier=(await kb('catalog')).snapshots[1];await summarize(v2,0,'核验后仍不能发布。');
  await run(confirm(compact),409);assert.equal(bodies.length,3);
  await run(undefined);assert.equal(sent(),undefined);assert.equal((await kb('catalog')).snapshots.length,3);
  const original=await kb('snapshot',{seq:earlier.seq});assert.deepEqual(original.packet,compact.packet);
  await kb('snapshot',{project:'other',seq:earlier.seq},404);
  const doc=JSON.parse(readFileSync('example.json','utf8'));doc.project=project;
  const rounds='/api/rounds';
  async function submit(revision){
    await post(rounds,{document:{...doc,revision}});
    const path=rounds+'/'+project+'/'+revision;const row=await post(path);
    row.answers.entries={A1:{v:'keep',note:'确认集合'},A2:{v:'alt',note:''},B1:{v:'later',note:'暂缓内容'},B2:{v:'no',note:'否决内容'}};
    await post(path+'/draft',{version:0,answers:row.answers});
    if(revision==='r1')assert.ok(!(await kb('catalog')).docs.some(d=>d.kind==='decisions'));
    await post(path+'/submit',{version:1});
  }
  await submit('r1');const d=await kb('read',{kind:'decisions'});
  assert.deepEqual(d.blocks.map(x=>x.part),['@fixed','A1','A2']);assert.ok(d.blocks[2].text.includes('绕行花市'));
  assert.doesNotMatch(JSON.stringify(d),/暂缓内容|全程走东岸|否决内容/);
  const prev=await preview(d);await submit('r2');await run(confirm(prev),409);assert.equal(bodies.length,4);
  await post('/internal/insights',{action:'limit',project,cap:0,maxOutput:null,version:0});
  await run(confirm(await preview(await read())),409);assert.equal(bodies.length,4);
  await stop();await start();assert.equal((await read()).version,2);assert.deepEqual((await kb('snapshot',{seq:earlier.seq})).packet,compact.packet);
  console.log('PASS 3.2: block identity, invalidation, search, source scope, approvals, both APIs, budget, snapshots, restart');
  await stop();
  const src=dirs[0]+'/desk.sqlite',legacy=new DatabaseSync(src);
  for(const t of ['kb32_packets','kb32_revs','kb32_briefs','kb32_snapshots','kb32_blobs'])legacy.exec(`DROP TABLE ${t}`);
  legacy.prepare('INSERT INTO tickets VALUES(?,?)').run('old',JSON.stringify({id:'old',project,state:'queued',jobs:[]}));
  legacy.exec('PRAGMA wal_checkpoint(TRUNCATE)');legacy.close();const before=readFileSync(src);
  env.DESK34_TEST_DIR=dirs[1];await start();await stop();
  for(const [args,status] of [[[],0],[['--apply'],0],[['--apply'],1]]){
    const r=spawnSync(process.execPath,['migrate.mjs',src,...args],{env,encoding:'utf8'});assert.equal(r.status,status,r.stderr);if(status)assert.match(r.stderr,/拒绝覆盖/);
  }
  assert.deepEqual(readFileSync(src),before);await start();
  const rep=await post('/internal/insights',{action:'report',project});assert.equal(rep.budget.cap,0);assert.equal(rep.totals.used,128);assert.equal(rep.profiles.length,0);
  assert.equal((await task('tickets')).tickets[0].state,'halted');assert.equal((await kb('catalog')).docs.length,3);assert.equal((await read()).blocks[1].text,'第二版需要离线交付。');
  assert.equal((await ai('state')).suppliers.length,0);
  console.log('PASS 3.1 offline migration: original bytes unchanged, budget + ledger, no provider, halted ticket, materials reindexed');
}finally{await stop();model.closeAllConnections();model.close();for(const d of dirs)rmSync(d,{recursive:true,force:true})}
