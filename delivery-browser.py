import os,subprocess,secrets,shutil
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
os.chdir(Path(__file__).parent)
d='test-'+secrets.token_hex(8);os.mkdir(d);base='http://127.0.0.1:19341'
p=subprocess.Popen(['node','server.mjs'],env=dict(os.environ,DESK30_TEST_DIR=d,DESK30_PORT='19341'),stdout=subprocess.PIPE)
try:
 assert p.stdout.readline()
 with sync_playwright() as pw:
  browser=pw.chromium.launch(channel='chrome');t=browser.new_page();t.set_default_timeout(10000);t.on('dialog',lambda a:a.accept());t.on('pageerror',lambda e:print(str(e)))
  def post(path,**data):
   r=t.request.post(base+path,data=data,headers={'Origin':base,'X-Review-Desk':'1'});assert r.ok,r.text();return r.json()
  post('/api/rounds',document=t.request.get(base+'/example.json').json());url='/api/rounds/river/r1';a=t.request.get(base+url).json()['answers'];a['entries']={'A1':{'v':'keep','note':''}};post(url+'/draft',answers=a,version=0);post(url+'/submit',version=1)
  t.goto(base+'/projects#river/r1');t.click('#deliveryPane summary');t.click('#schedule');expect(t.locator('#tickets')).to_contain_text('等待证据',timeout=13000);t.get_by_text('查看验收 →',exact=True).first.click();t.wait_for_selector('#proof');t.set_input_files('#proof',dict(name='sample.log',mimeType='text/plain',buffer=b'offline sample'));t.click('#attach');t.wait_for_selector('#proofBox button[title]');t.locator('nav button').nth(1).click();t.click('[data-v="keep"]');t.click('#send');t.wait_for_selector('#send',state='detached');t.goto(base+'/tasks?project=river');expect(t.locator('#tickets')).to_contain_text('已逐项验收',timeout=10000);print('PASS browser: schedule -> review -> attach -> human decision -> done');browser.close()
finally:
 p.terminate();p.wait();shutil.rmtree(d)
