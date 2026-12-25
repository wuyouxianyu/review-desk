import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {readFileSync,mkdirSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createReview} from './core.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='test-'+randomBytes(8).toString('hex');mkdirSync(dir);
const env={...process.env,DESK30_TEST_DIR:dir,DESK30_PORT:'19327'},origin='http://127.0.0.1:19327';
const child=f=>spawn(process.execPath,[f],{env,stdio:['pipe','pipe','inherit']});
const server=child('server.mjs'),mcp=child('mcp.mjs');
const lines=createInterface({input:mcp.stdout})[Symbol.asyncIterator]();let i=0;
async function rpc(method,params){mcp.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++i,method,params})+'\n');const x=JSON.parse((await lines.next()).value);assert.equal(x.id,i);assert.ok(!x.error);return x.result}
async function tool(name,args={},fail=false){const r=await rpc('tools/call',{name,arguments:args});assert.equal(!!r.isError,fail);return fail?r.content[0].text:JSON.parse(r.content[0].text)}
async function http(path,body,status=200,ui=false){const r=await fetch(origin+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{'Content-Type':'application/json',...(ui?{Origin:origin,'X-Review-Desk':'1'}:{})}});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data}
const doc=JSON.parse(readFileSync('example.json','utf8')),target={project:'river',revision:'r1'},root='/api/v1/rounds',path=root+'/river/r1',ui='/api/rounds/river/r1';
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('start failed')})]);
 assert.equal((await http('/openapi.json')).openapi,'3.1.0');
 assert.equal((await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})).protocolVersion,'2025-06-18');
 mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
 assert.equal((await rpc('tools/list')).tools.length,5);
 const first=await tool('review_submit',{document:doc});assert.equal(first.url,origin+'/#river/r1');
 await http(root,{document:doc},409);await http(root,{document:doc,answers:{}},400);
 assert.equal((await tool('review_list')).rounds.length,1);assert.equal((await tool('review_document',target)).document.title,doc.title);
 const review=createReview(doc);const answers=review.change(review.empty(),'A1',{v:'keep',note:'private-note'});
 await http(ui+'/draft',{version:0,answers},200,true);
 for(const p of [root,path,path+'/document',path+'/feedback'])assert.ok(!JSON.stringify(await http(p)).includes('private-note'));
 assert.equal((await tool('review_status',target)).selected,1);
 assert.equal((await tool('review_get_decisions',target)).status,'pending');
 await http(path+'/submit',{version:1},404);await http(path+'/draft',{answers},404);await http(path+'/feedback',{},405);await tool('review_vote',target,true);
 const second={document:{...doc,revision:'r2'},carry:'r1'};await http(root,second,409);
 await http(ui+'/submit',{version:1},200,true);
 const result=await tool('review_get_decisions',target);assert.equal(result.answers.entries.A1.note,'private-note');
 assert.deepEqual(await http(path+'/feedback'),result);
 await http(root,second,201);assert.equal((await tool('review_status',{...target,revision:'r2'})).selected,1);
 console.log('PASS: MCP stdio init/list/5 tools, REST 201/400/404/405/409, draft privacy, human submit, feedback, carry');
}finally{for(const p of [mcp,server])if(p.exitCode===null){const done=once(p,'exit');p.kill();await done}rmSync(dir,{recursive:true,force:true})}
