// Test-only preload: force both external adapters through a local Node fixture.
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
if(!/^test-[a-f0-9]{16}$/.test(process.env.DESK33_TEST_DIR||'')||process.env.DESK33_FIXTURE!=='yes')throw Error('仅限隔离测试');
const dir=realpathSync(resolve(process.env.DESK33_TEST_DIR));
globalThis[Symbol.for('desk.fixture')]=true;
process.env.DESK33_ROOTS=dir;process.env.DESK33_CODEX=process.env.DESK33_CLAUDE=process.execPath;
const spawn=cp.spawn;
cp.spawn=(exe,args,opts)=>{
 assert.equal(realpathSync(exe),realpathSync(process.execPath));assert.equal(opts.cwd,dir);assert.equal(opts.shell,false);
 const codex=args[0]==='exec';assert.deepEqual(args,codex?['exec','--sandbox','read-only','--skip-git-repo-check','--ephemeral','-']:['-p','--tools','','--permission-mode','dontAsk','--no-session-persistence','--output-format','text']);
 return spawn(process.execPath,['-e',`let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{if(!s.includes('fixture-check'))process.exit(2);console.error('fixture-log');console.log('mock-${codex?'codex':'claude'} OK')})`],opts);
};syncBuiltinESMExports();
