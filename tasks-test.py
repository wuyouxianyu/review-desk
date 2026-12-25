# Optional Chrome smoke test. Requires Python Playwright. Never enables external agents.
import os, secrets, subprocess, shutil
from playwright.sync_api import sync_playwright, expect
os.chdir(os.path.dirname(os.path.abspath(__file__)))
d='test-'+secrets.token_hex(8)
os.mkdir(d)
base='http://127.0.0.1:19331'
headers={'Origin':base,'X-Review-Desk':'1'}
def start():
 p=subprocess.Popen(['node','server.mjs'],env=dict(os.environ,DESK30_TEST_DIR=d,DESK30_PORT='19331'),stdout=subprocess.PIPE)
 assert p.stdout.readline()
 return p
p=start()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(channel='chrome',headless=True)
  t=b.new_page();t.set_default_timeout(6500);t.on('pageerror',lambda e:print(str(e)))
  req=t.request
  def call(**data):return req.post(base+'/internal/tasks',data=data,headers=headers)
  assert call(action='start').status==403
  assert call(action='list').json()['engines']==['demo']
  assert req.get(base+'/api/v1/tasks').status==404
  t.goto(base+'/tasks');t.wait_for_selector('#engine option',state='attached')
  t.once('dialog',lambda x:x.dismiss());t.click('#start');assert call(action='list').json()['jobs']==[]
  t.on('dialog',lambda x:x.accept());t.click('#start');expect(t.locator('#log')).to_contain_text('接收');t.click('#stop');expect(t.locator('#state')).to_have_text('已停止');assert not t.is_visible('#accept')
  t.click('#retry');expect(t.locator('#state')).to_contain_text('正常退出',timeout=8000);expect(t.locator('#output')).to_contain_text('模拟执行结束');t.fill('#summary','仅验证流程');t.click('#accept');t.wait_for_url('**/#demo/job-*');print('PASS stop, retry, review')
  rows=req.get(base+'/api/v1/rounds').json()['rounds'];assert len(rows)==1 and rows[0]['total']==2 and rows[0]['selected']==0
  t.goto(base+'/tasks');t.fill('#timeout','1');t.click('#start');expect(t.locator('#state')).to_have_text('已超时');assert not t.is_visible('#accept')
  t.set_viewport_size({'width':375,'height':800});print('mobile overflow',t.evaluate('document.documentElement.scrollWidth-innerWidth'))
  b.close()
 p.terminate();p.wait();p=start()
 import urllib.request,json
 request=urllib.request.Request(base+'/internal/tasks',data=b'{"action":"list"}',headers={**headers,'Content-Type':'application/json'})
 assert len(json.load(urllib.request.urlopen(request))['jobs'])==3
 print('PASS cancellation, timeout, 2 unvoted checks, restart history')
finally:
 p.terminate();p.wait();shutil.rmtree(d)
