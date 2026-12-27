"""意图对齐：本地端到端测试。只连接回环模拟器，所有数据在临时库。"""
import json, os, secrets, shutil, subprocess, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect

os.chdir(Path(__file__).parent)
base = 'http://127.0.0.1:19375'
d = 'test-' + secrets.token_hex(8)
requests, dialogs, errors = [], [], []
correction = '界面克制，层级清楚；保留信息密度。<em>不加渐变</em>'
proposal = {'answer': '把重点留给内容。', 'intents': [
    {'kind': 'explicit', 'text': '你要求信息清楚。'},
    {'kind': 'inferred', 'text': '假设你喜欢动效。'},
    {'kind': 'question', 'text': '是否优先支持小屏？'}]}

class Model(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        requests.append(req['messages'])
        response = json.dumps(proposal, ensure_ascii=False) if isinstance(proposal, dict) else proposal
        result = {'choices': [{'message': {'content': response}, 'finish_reason': 'stop'}],
                  'usage': {'prompt_tokens': 30, 'completion_tokens': 20, 'total_tokens': 50}}
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())

mock = ThreadingHTTPServer(('127.0.0.1', 0), Model)
threading.Thread(target=mock.serve_forever, daemon=True).start()
Path(d).mkdir()
proc = subprocess.Popen(['node', 'server.mjs'], env=dict(os.environ, DESK34_TEST_DIR=d, DESK34_PORT='19375'), stdout=subprocess.PIPE)
try:
    assert proc.stdout.readline()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        t = browser.new_page(viewport={'width': 1300, 'height': 850})
        t.set_default_timeout(6000)
        t.on('dialog', lambda dlg: (dialogs.append(dlg.message), dlg.accept()))
        t.on('pageerror', lambda err: errors.append(str(err)))
        def api(path, **body):
            r = t.request.post(base+'/api/ai/'+path, data=body, headers={'Origin':base, 'X-Review-Desk':'1'})
            assert r.ok, r.status
            return r.json()
        def send(text):
            t.fill('#prompt', text)
            t.click('#run')
            expect(t.locator('#prompt')).to_have_value('')
        t.goto(base+'/#!ai/work')
        expect(t.locator('#align')).to_be_checked()
        expect(t.locator('#iaTry')).to_have_attribute('href','/#!ai/intent-demo')
        t.goto(base+'/#!ai/intent-demo')
        t.click('[data-act=demo]')
        expect(t.locator('.ia-card')).to_have_count(3)
        expect(t.locator('#history')).to_contain_text('渐变')
        guess = t.locator('[data-kind=inferred]')
        guess.locator('[data-act=edit]').click()
        guess.locator('[data-act=apply]').click()
        expect(t.locator('#iaStatus')).to_contain_text('请先写下')
        guess.locator('textarea').fill(correction)
        guess.locator('[data-act=apply]').click()
        expect(t.locator('#iaPreview')).to_contain_text(correction)
        expect(t.locator('#iaPreview em')).to_have_count(0)
        expect(t.locator('#manifest')).to_contain_text(correction)
        expect(t.locator('#manifest')).not_to_contain_text('视觉冲击')
        t.click('[data-act=reuse]')
        expect(t.locator('#prompt')).to_have_value('把 Review Desk 的界面做得更高级一点。')
        t.set_viewport_size({'width':375,'height':812})
        assert t.evaluate('document.documentElement.scrollWidth <= innerWidth')
        t.set_viewport_size({'width':1300,'height':850})
        t.reload()
        expect(guess.locator('.ia-fixed')).to_contain_text(correction)
        expect(t.locator('#iaPreview')).to_be_hidden()
        assert not requests and not api('state', project='work')['alignment']['items']
        provider=api('provider',base=f'http://127.0.0.1:{mock.server_port}/v1',key='')
        api('save',supplier=provider['id'],providerStamp=provider['stamp'],model='mock',protocol='chat')
        t.goto(base+'/#!ai/work')
        send('我希望界面更清楚。')
        expect(t.locator('#history')).to_contain_text('把重点留给内容。')
        expect(t.locator('#history')).not_to_contain_text('假设你喜欢动效')
        expect(t.locator('.ia-card')).to_have_count(3)
        assert len(requests)==1
        t.click('[data-kind=explicit] [data-act=confirmed]')
        expect(t.locator('[data-kind=explicit]')).to_contain_text('已确认')
        t.click('[data-kind=question] [data-act=deferred]')
        expect(t.locator('[data-kind=question] [data-act=pending]')).to_be_visible()
        guess.locator('[data-act=edit]').click()
        guess.locator('textarea').fill(correction)
        guess.locator('[data-act=apply]').click()
        expect(t.locator('#iaPreview')).to_contain_text(correction)
        t.click('[data-act=reuse]')
        t.click('#run')
        expect(t.locator('#history .turn')).to_have_count(2)
        expect(t.locator('#iaPreview')).to_be_hidden()
        assert correction in dialogs[-1]
        assert len(requests)==2 and len(requests[-1])==2
        context=json.loads(requests[-1][-1]['content'])['context']
        assert context['confirmedIntents']==[correction]
        assert '假设你喜欢动效' not in json.dumps(requests[-1],ensure_ascii=False)
        t.select_option('#iaTurn',index=1)
        expect(guess.locator('.ia-fixed')).to_contain_text(correction)
        guess.locator('[data-act=pending]').click()
        expect(guess.locator('.ia-fixed')).to_have_count(0)
        t.uncheck('#align')
        proposal='没有复述的普通讨论'
        send('只讨论')
        expect(t.locator('#history')).to_contain_text(proposal)
        assert 'confirmedIntents' not in json.loads(requests[-1][-1]['content'])['context']
        t.check('#align')
        proposal='普通回答仍可阅读'
        send('允许格式降级')
        expect(t.locator('#iaReview')).to_contain_text('未返回有效')
        expect(t.locator('#history')).to_contain_text(proposal)
        assert not errors,errors
        browser.close()
        print('PASS UI: local demo, correction, preview, replay, selective outbound payload, reset, historical review, withdrawal, opt-out, fallback, 375px')
finally:
    if proc.poll() is None: proc.terminate()
    proc.wait(); mock.shutdown(); mock.server_close(); shutil.rmtree(d)
