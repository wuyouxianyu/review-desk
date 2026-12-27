"""End-to-end knowledge UI. Uses loopback, disposable DB and an offline mock model."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import threading,subprocess,shutil,secrets,json,os
os.chdir(Path(__file__).parent)
d='test-'+secrets.token_hex(8)
base='http://127.0.0.1:19353'
requests=[]
class LocalModel(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_POST(self):
        obj=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        requests.append(obj)
        resp={'choices':[{'message':{'content':'已检查本地样本'},'finish_reason':'stop'}],'usage':{'prompt_tokens':90,'completion_tokens':7,'total_tokens':97}}
        self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps(resp).encode())
mock=ThreadingHTTPServer(('127.0.0.1',0),LocalModel)
threading.Thread(target=mock.serve_forever,daemon=True).start()
p=subprocess.Popen(['node','server.mjs'],env=dict(os.environ,DESK34_TEST_DIR=d,DESK34_PORT='19353'),stdout=subprocess.PIPE)
try:
    assert p.stdout.readline()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome');t=browser.new_page(viewport={'width':1366,'height':900});t.set_default_timeout(6500)
        errors=[];t.on('pageerror',lambda error:errors.append(str(error)));t.on('dialog',lambda dlg:dlg.accept())
        def api(path,**body):
            r=t.request.post(base+path,data=body,headers={'Origin':base,'X-Review-Desk':'1'});assert r.ok,(r.status,r.text()[:200]);return r.json()
        def kb(action,**kw):return api('/internal/knowledge',project='work',action=action,**kw)
        provider=api('/api/ai/provider',name='本机模拟',base='http://127.0.0.1:%s/v1'%mock.server_port,key='')
        api('/api/ai/save',supplier=provider['id'],providerStamp=provider['stamp'],model='local',protocol='chat')
        t.goto(base+'/knowledge?project=work');expect(t.locator('#stats strong')).to_have_count(4)
        t.click('#sample');expect(t.locator('#text')).not_to_be_empty();t.click('#cancel');expect(t.locator('#empty')).to_be_visible()
        raw='# 第一节\n发布之前，必须由人类给出明确的执行授权。保存所有日志并运行回归测试。\n\n# 第二节\n只在本地预览。'
        t.set_input_files('#upload',{'name':'release.md','mimeType':'text/markdown','buffer':raw.encode()});expect(t.locator('#name')).to_have_value('release.md');t.click('#save')
        expect(t.locator('#blocks .kb-block')).to_have_count(2);first=t.locator('.kb-block').first
        first.locator('summary').click();first.locator('textarea').fill('人工授权后才能发布。');first.locator('button').click();expect(first.locator('summary')).to_contain_text('已确认摘要')
        t.click('#edit');t.fill('#text',raw.replace('只在本地预览。','新版本只交付测试包。'));t.click('#save');expect(t.locator('#delta')).to_contain_text('1 段未变，1 段新增或变化');expect(first.locator('summary')).to_contain_text('人工授权')
        t.select_option('#versions','1');expect(t.locator('#blocks')).to_contain_text('只在本地预览');expect(t.locator('#edit')).not_to_be_visible()
        t.select_option('#versions','2');expect(t.locator('#edit')).to_be_visible();t.fill('#query','人工授权');t.click('#searchForm button');expect(t.locator('#sources .kb-source')).to_have_count(1);t.click('#sources .kb-source')
        if os.getenv('DESK34_CAPTURE')=='yes':t.screenshot(path='inspect32.png',full_page=True)
        t.click('#toAI');t.click('#kbPicker summary');t.check('#kbChoices .kb-row input');t.fill('#prompt','检查发布要求');t.click('#run');expect(t.locator('#info')).to_contain_text('未确认');assert not requests
        t.click('#kbPreview');expect(t.locator('#kbBytes')).to_contain_text('1 段摘要 + 1 段原文');expect(t.locator('#kbText')).to_contain_text('人工授权后才能发布');expect(t.locator('#kbText')).not_to_contain_text('保存所有日志')
        t.click('#kbApprove');expect(t.locator('#manifest')).to_contain_text('知识引用');t.click('#run');expect(t.locator('#history')).to_contain_text('已检查本地样本');expect(t.locator('#kbState')).to_have_text('本次不引用')
        assert len(requests)==1
        packet=json.loads(requests[0]['messages'][-1]['content'])['context']['knowledge']
        assert packet[0]['version']==2 and packet[0]['blocks'][0]['summary']=='人工授权后才能发布。' and '只交付测试包' in packet[0]['blocks'][1]['text']
        t.click('#kbChoices button');t.locator('.kb-parts input').last.check();t.click('#kbPreview');expect(t.locator('#kbBytes')).to_contain_text('0 段摘要 + 1 段原文');t.click('#kbApprove')
        kb('save',name='release.md',version=2,text=raw+'第三版',confirmed=True)
        t.fill('#prompt','检查新版本');t.click('#run');expect(t.locator('#info')).to_contain_text('重新预览');assert len(requests)==1
        t.click('#kbRefresh');expect(t.locator('#kbChoices')).to_contain_text('v3');t.check('#kbChoices .kb-row input');t.select_option('#kbMode','full');t.click('#kbPreview');expect(t.locator('#kbText')).to_contain_text('第三版')
        t.set_viewport_size({'width':375,'height':820});assert t.evaluate('document.documentElement.scrollWidth-innerWidth')==0
        t.click('.menu a[href^="/knowledge"]');expect(t.locator('#snapshots')).to_contain_text('v2');t.click('#snapshots summary');expect(t.locator('#snapshots pre')).to_contain_text('新版本只交付测试包');assert t.evaluate('document.documentElement.scrollWidth-innerWidth')==0
        assert not errors,errors;assert len(requests)==1;print('PASS UI: local import, notes, version switch, search, explicit opt-in, compact POST, partial selection, stale block, snapshot replay, 375px')
        browser.close()
finally:
    p.terminate();p.wait();mock.shutdown();mock.server_close();shutil.rmtree(d,ignore_errors=True)
