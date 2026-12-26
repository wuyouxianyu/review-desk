# Isolated browser + HTTP integration; no model or real executor.
import os,json,secrets,subprocess,shutil,time
from playwright.sync_api import sync_playwright,expect
os.chdir(os.path.dirname(os.path.abspath(__file__)))
d='test-'+secrets.token_hex(8);os.mkdir(d)
base='http://127.0.0.1:19335'; project='river'
p=subprocess.Popen(['node','server.mjs'],env=dict(os.environ,DESK33_TEST_DIR=d,DESK33_PORT='19335'),stdout=subprocess.PIPE)
try:
 assert p.stdout.readline()
 with sync_playwright() as pw:
  browser=pw.chromium.launch(channel='chrome');t=browser.new_page();t.set_default_timeout(8500);t.on('pageerror',lambda e:print(str(e)));t.on('dialog',lambda x:x.accept());req=t.request
  def api(path,body=None,code=200):
   r=req.fetch(base+path,method='POST' if body else 'GET',headers={'Origin':base,'X-Review-Desk':'1'},data=body);assert r.status==code,(r.status,r.text());return r.json()
  def task(action,code=200,**data):return api('/internal/tasks',dict(action=action,project=project,**data),code)
  def submit(rev,votes):
   url='/api/rounds/river/'+rev;r=api(url);a=r['answers'];a['entries'].update({k:{'v':v,'note':'修订说明' if v=='change' else ''} for k,v in votes.items()});api(url+'/draft',dict(version=r['version'],answers=a));api(url+'/submit',dict(version=r['version']+1))
  t.goto(base+'/#!ai/river');t.set_input_files('#upload',{'name':'brief.md','mimeType':'text/markdown','buffer':b'archive check'});t.wait_for_selector('#f0');t.click('#archive');expect(t.locator('#info')).to_contain_text('归档');t.reload();t.click('#loadDocs');t.wait_for_selector('#f0');assert not t.is_checked('#f0');assert not api('/internal/tasks',dict(project='other',action='materials'))['files']
  doc=api('/example.json');api('/api/rounds',{'document':doc});task('scope',409,source='r1');submit('r1',{'A1':'keep','A2':'alt','B1':'later'})
  plan=task('scope',source='r1');assert plan['excluded']==['B1','B2'];assert '绕行花市' in plan['criteria'] and '全程走东岸' not in plan['criteria'] and '14:00' not in plan['criteria'];spec=dict(source='r1',criteria=plan['criteria'],prompt=plan['prompt'],engine='demo',root='demo',timeout=1)
  task('start',403,**spec);task('start',409,confirmed=True,**{**spec,'criteria':'额外要求'});task('start',409,confirmed=True,**{**spec,'source':None})
  jid=task('start',confirmed=True,**spec)['id'];time.sleep(1.8);assert len(task('get',id=jid)['issues'])==3
  def run(rev):
   t.goto(base+'/projects#river/'+rev);t.click('#start');expect(t.locator('#accept')).to_be_visible();t.click('#accept');t.wait_for_url('**/#river/job-*');return t.url.split('/')[-1]
  a=run('r1');submit(a,{'C1':'keep','C2':'change'});r=task('scope',source=a);assert r['passed']==['C1'] and len(r['lines'])==1 and '绕行花市' in r['criteria'] and '17:30' not in r['criteria'];new=run(a);row=api('/api/rounds/river/'+new);assert row['answers']['entries']['C1']['v']=='keep' and not row['answers']['entries']['C2']['v'];assert api('/api/rounds/river/'+a)['answers']['entries']['C2']['v']=='change';submit(new,{'C2':'keep'});assert task('scope',source=new)['lines']==[]
  t.goto(base+'/projects#river/'+new);expect(t.locator('#summary')).to_have_text('无需派发');t.set_viewport_size({'width':375,'height':810});assert t.evaluate('document.documentElement.scrollWidth-innerWidth')==0
  print('PASS: material isolation, decision gate, timeout issues, Chrome dispatch, incremental rework & inherited approval, final closure, mobile');browser.close()
finally:
 p.terminate();p.wait();shutil.rmtree(d)
