import os,subprocess,secrets,sqlite3,shutil,time,hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
os.chdir(Path(__file__).parent)
d='test-'+secrets.token_hex(8);os.mkdir(d);base='http://127.0.0.1:19336'
env=dict(os.environ,DESK33_TEST_DIR=d,DESK33_PORT='19336',DESK33_FIXTURE='yes')
def start():
 p=subprocess.Popen(['node','--import','./adapter-fixture.mjs','server.mjs'],env=env,stdout=subprocess.PIPE);assert p.stdout.readline();return p
p=start()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(channel='chrome');t=b.new_page();t.set_default_timeout(5500);t.on('dialog',lambda x:x.accept());t.on('pageerror',lambda e:print(str(e)))
  def api(path,body=None,status=200):
   r=t.request.fetch(base+path,method='POST' if body else 'GET',data=body,headers={'Origin':base,'X-Review-Desk':'1'});assert r.status==status,(r.status,r.text());return r.json()
  def task(action,**data):return api('/internal/tasks',dict(action=action,**data))
  doc=api('/example.json');api('/api/rounds',dict(document=doc));doc['revision']='r2';doc['batches'][0]['items'][0]['proposal']='18:15 改期';api('/api/rounds',dict(document=doc))
  t.goto(base+'/projects#river');t.wait_for_selector('.edge');assert t.locator('.menu a').count()==8;assert t.locator('.menu a[href^="/graph"]').inner_text()=='任务编排';assert t.locator('.menu a[href^="/knowledge"]').inner_text()=='项目知识库';assert t.locator('.menu a[href^="/insights"]').inner_text()=='成本与效率';assert t.locator('.metrics strong').first.inner_text()=='2';t.click('.edge button');expect(t.locator('.detail strong')).to_contain_text('B1');t.click('#overview details summary');expect(t.locator('.compare').first).to_contain_text('18:15');print('PASS project metrics, graph, diff')
  t.goto(base+'/#river/r1');proof=t.screenshot();t.set_input_files('#proof',dict(name='run.png',mimeType='image/png',buffer=proof));t.click('#attach');t.wait_for_selector('#proofBox button[title]');t.reload()
  with t.expect_download() as download:t.click('#proofBox button[title]')
  assert Path(download.value.path()).read_bytes()==proof
  api('/api/rounds/river/r1/submit',dict(version=0));api('/internal/desk',dict(project='river',revision='r1',action='attach',confirmed=True,item='A1',name='more.log',data='YQ=='),409);print('PASS screenshot bytes, freeze')
  for page in ['/projects#river','/#!ai/river','/?project=river','/tasks?project=river','/integrations','/insights?project=river','/knowledge?project=river','/graph?project=river']:
   t.set_viewport_size(dict(width=375,height=840));t.goto(base+page);t.wait_for_selector('.menu a');t.wait_for_timeout(300);assert t.locator('.menu a').count()==8;assert t.locator('.menu a[href^="/graph"]').inner_text()=='任务编排';assert t.locator('.menu a[href^="/knowledge"]').inner_text()=='项目知识库';assert t.locator('.menu a[href^="/insights"]').inner_text()=='成本与效率';assert t.evaluate('document.documentElement.scrollWidth-innerWidth')==0,page
  for engine in ['codex','claude']:
   j=task('start',project='fixture'+engine,engine=engine,root=task('list')['roots'][0],confirmed=True,timeout=15,prompt='fixture-check',criteria='one')['id']
   for _ in range(40):
    info=task('get',id=j)
    if info['state']!='running':break
    time.sleep(.1)
   assert info['state']=='finished' and ('mock-'+engine) in info['output'] and 'fixture-log' in info['log'],info
   task('accept',id=j,confirmed=True,summary=info['output']);url='/api/rounds/fixture'+engine+'/job-'+j;r=api(url);r['answers']['entries']={'C1':{'v':'keep','note':''}};api(url+'/draft',dict(version=r['version'],answers=r['answers']));api(url+'/submit',dict(version=r['version']+1));assert api(url)['submitted']
  print('PASS 375px all modules, mock adapters stdin/args/log/output -> submitted acceptance');b.close()
 p.terminate();p.wait();src=Path(d)/'legacy.sqlite';dst=Path(d)/'desk.sqlite';db=sqlite3.connect(dst);legacy=sqlite3.connect(src);db.backup(legacy);legacy.executescript('DROP TABLE kb32_packets; DROP TABLE kb32_revs; DROP TABLE kb32_briefs; DROP TABLE kb32_blobs; DROP TABLE kb32_snapshots; DROP TABLE tickets; DROP TABLE usage31; DROP TABLE limits31; DROP TABLE rates31;');legacy.commit();legacy.close();db.close();env['DESK33_TEST_DIR']='test-'+secrets.token_hex(8);os.mkdir(env['DESK33_TEST_DIR']);p=start();p.terminate();p.wait();before=hashlib.sha256(src.read_bytes()).digest()
 for args,ok in [([],True),(['--apply'],True),(['--apply'],False)]:
  r=subprocess.run(['node','migrate.mjs',str(src),*args],env=env,capture_output=True);assert (r.returncode==0)==ok,r.stderr
  if not ok:assert '拒绝覆盖'.encode() in r.stderr
 with sqlite3.connect(Path(env['DESK33_TEST_DIR'])/'desk.sqlite') as migrated:assert migrated.execute('SELECT data FROM evidence').fetchone()[0]==proof
 migrated.close()
 assert before==hashlib.sha256(src.read_bytes()).digest();assert list(Path(env['DESK33_TEST_DIR']).glob('*.before-*'));print('PASS legacy schema preflight, apply, backup, source unchanged, conflict rejected')
finally:
 p.terminate();p.wait()
 for path in {d,env['DESK33_TEST_DIR']}:shutil.rmtree(path)
