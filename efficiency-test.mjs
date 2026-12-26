import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {efficiency} from './efficiency.mjs';
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE jobs(id TEXT,record TEXT); CREATE TABLE rounds(project TEXT,revision TEXT,created TEXT,submitted TEXT,document TEXT,snapshot TEXT);');
const clock=n=>new Date(1770000000000+n).toISOString();
function add(id,state,extra={},votes,project='alpha'){
  const job={id,state,project,engine:'demo',start:clock(0),end:clock(1000),root:'redacted-dir',prompt:'redacted-prompt',...extra};
  if(votes!==undefined){
    job.review='local-path';
    db.prepare('INSERT INTO rounds VALUES (?,?,?,?,?,?)').run(project,'job-'+id,clock(1200),votes?clock(3200):null,
      JSON.stringify({batches:[{items:[{id:'a'},{id:'b'}]}]}),votes?JSON.stringify({entries:{a:{v:'keep'},b:{v:votes}}}):null);
  }
  db.prepare('INSERT INTO jobs VALUES (?,?)').run(id,JSON.stringify(job));
}
assert.equal(efficiency(db).summary.avgMs,null);
add('j1','finished',{},'keep');add('j2','finished',{},'change');add('j3','finished',{kind:'rework'},'keep');
add('j4','timeout');add('j5','finished',{parent:'j4'},null);add('j6','running',{end:null});add('j7','interrupted',{end:clock(80000)});
add('j8','finished',{},undefined,'other');add('j9','stopped',{},undefined,'other');
const p=efficiency(db,'alpha',Date.parse(clock(4200)));
assert.deepEqual(p.summary,{total:7,running:1,finished:4,failed:2,avgMs:1000,totalMs:5000,firstReviewed:2,firstPassed:1,reworks:1,retries:1,accepted:2,waiting:1});
const get=id=>p.rows.find(r=>r.id===id);
assert.equal(get('j1').waitMs,2000);assert.equal(get('j5').waitMs,3000);assert.equal(get('j6').ms,4200);assert.equal(get('j7').ms,null);
assert.equal(efficiency(db).summary.total,9);assert.ok(!JSON.stringify(p).includes('redacted'));db.close();
console.log('PASS 3.1: execution clock, review wait, submitted first-pass denominator, rework/retry, interruption, isolation');
