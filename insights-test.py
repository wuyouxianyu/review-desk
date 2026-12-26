"""End-to-end budget and migration checks. Loopback only; never read user data."""
import json, os, secrets, shutil, sqlite3, subprocess, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
os.chdir(Path(__file__).parent)
base='http://127.0.0.1:19342'
class Model(BaseHTTPRequestHandler):
    calls=0
    def log_message(self,*args):pass
    def do_POST(self):
        request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert request['max_completion_tokens']==512
        Model.calls+=1
        reply={'choices':[{'message':{'content':'realistic offline fixture'},'finish_reason':'stop'}]}
        if Model.calls==1:reply['usage']={'prompt_tokens':150,'completion_tokens':50,'total_tokens':200}
        self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps(reply).encode())
mock=ThreadingHTTPServer(('127.0.0.1',0),Model)
threading.Thread(target=mock.serve_forever,daemon=True).start()
dirs=['test-'+secrets.token_hex(8) for _ in range(2)]
env=dict(os.environ,DESK33_PORT='19342',DESK33_TEST_DIR=dirs[0]);proc=None

def start():
    global proc
    proc=subprocess.Popen(['node','server.mjs'],env=env,stdout=subprocess.PIPE)
    assert proc.stdout.readline()

def stop():
    if proc and proc.poll() is None:proc.terminate();proc.wait()
try:
    start()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome');t=browser.new_page(viewport={'width':1376,'height':950});t.set_default_timeout(5500)
        errors=[];t.on('pageerror',lambda e:errors.append(str(e)));t.on('dialog',lambda d:d.accept())
        def api(path,**body):
            r=t.request.post(base+path,data=body,headers={'Origin':base,'X-Review-Desk':'1'});assert r.ok,r.status;return r.json()
        provider=api('/api/ai/provider',base='http://127.0.0.1:%s/v1'%mock.server_port,name='离线示例',key='')
        api('/api/ai/save',supplier=provider['id'],providerStamp=provider['stamp'],model='local-a',protocol='chat')
        t.goto(base+'/insights');t.select_option('#scope','work');t.fill('#cap','1000');t.fill('#maxOutput','512');t.click('#limits button');expect(t.locator('#notice')).to_contain_text('预算已保存')
        t.click('#pricePane summary');t.fill('#inRate','5');t.fill('#outRate','20');t.click('#prices button');expect(t.locator('#notice')).to_contain_text('单价已保存')
        t.click('.menu a[href^="/#!ai"]');expect(t.locator('#balance')).to_contain_text('1,000');t.click('#test');expect(t.locator('#info')).to_contain_text('连接正常');expect(t.locator('#balance')).to_contain_text('可用 800')
        t.click('#test');expect(t.locator('#balance')).to_contain_text('待核账');t.click('#test');expect(t.locator('#info')).to_contain_text('补录');assert Model.calls==2
        t.click('.menu a[href^="/insights"]');expect(t.locator('#totals')).to_contain_text('0.00175');expect(t.locator('#list tr')).to_have_count(2)
        t.click('#list button');t.fill('#manualIn','130');t.fill('#manualOut','40');t.click('#resolve .primary');expect(t.locator('#overview')).to_contain_text('可用 630');expect(t.locator('#list')).to_contain_text('人工补录');expect(t.locator('#totals')).to_contain_text('0.0032')
        with t.expect_download() as down:t.click('#download')
        report=json.loads(Path(down.value.path()).read_text(encoding='utf8'));assert report['totals']['used']==370 and report['budget']['held']==0;assert 'profiles' not in report and 'realistic offline fixture' not in str(report)
        if os.getenv('DESK33_CAPTURE')=='yes':t.screenshot(path='check-insights.png',full_page=True)
        t.click('#jobs');expect(t.locator('#empty')).to_contain_text('免费模拟');t.click('#calls');t.set_viewport_size({'width':375,'height':812});assert t.evaluate('document.documentElement.scrollWidth-innerWidth')==0
        assert not errors,errors;browser.close()
    print('PASS insights: price, usage, balance, missing receipts, blocked requests, reconciliation, export, mobile')
    stop();src=Path(dirs[0])/'old30.sqlite';db=sqlite3.connect(Path(dirs[0])/'desk.sqlite');old=sqlite3.connect(src);db.backup(old);db.close()
    old.executescript('DROP TABLE kb32_packets; DROP TABLE kb32_revs; DROP TABLE kb32_briefs; DROP TABLE kb32_blobs; DROP TABLE kb32_snapshots; DROP TABLE usage31; DROP TABLE rates31; DROP TABLE limits31;')
    old.execute('INSERT INTO tickets VALUES(?,?)',('demo',json.dumps(dict(id='demo',jobs=[],state='queued',project='work'))));old.commit();old.close()
    before=src.read_bytes();env['DESK33_TEST_DIR']=dirs[1];start();stop()
    for args in [[],['--apply']]:subprocess.run(['node','migrate.mjs',str(src),*args],env=env,capture_output=True,check=True)
    assert src.read_bytes()==before
    dst=sqlite3.connect(Path(dirs[1])/'desk.sqlite');assert json.loads(dst.execute('SELECT record FROM tickets').fetchone()[0])['state']=='halted'
    for table in ['profiles','suppliers','usage31','limits31','rates31']:assert not dst.execute('SELECT count(*) FROM '+table).fetchone()[0]
    dst.close();print('PASS 3.0 backup: old dispatch authorization revoked, source unchanged, clean model settings and ledger')
finally:
    stop();mock.shutdown();mock.server_close()
    for d in dirs:shutil.rmtree(d,ignore_errors=True)
