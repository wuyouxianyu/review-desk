"""Dependency editor, streamed state changes and cancellation on loopback."""
import os,json,shutil,subprocess,secrets
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
os.chdir(Path(__file__).parent)
d='test-'+secrets.token_hex(8);base='http://127.0.0.1:19362'
p=subprocess.Popen(['node','server.mjs'],env=dict(os.environ,DESK34_TEST_DIR=d,DESK34_PORT='19362'),stdout=subprocess.PIPE)
try:
    assert p.stdout.readline()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome');page=browser.new_page(viewport={'width':1366,'height':940});page.set_default_timeout(8000)
        errors=[];calls=[];page.on('dialog',lambda dlg:dlg.accept());page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('request',lambda r:calls.append(r.post_data_json['action']) if r.url.endswith('/internal/tasks') and r.method=='POST' else None)
        def api(path,body=None):
            r=page.request.fetch(base+path,method='POST' if body else 'GET',data=body,headers={'Origin':base,'X-Review-Desk':'1'});assert r.ok,r.text();return r.json()
        def submit(rev,choices):
            path='/api/rounds/river/'+rev;r=api(path);ans=r['answers'];ans['entries']={key:{'v':v,'note':''} for key,v in choices.items()}
            api(path+'/draft',dict(answers=ans,version=r['version']));api(path+'/submit',dict(version=r['version']+1))
        page.goto(base+'/graph?project=river');expect(page.locator('#mapLabel')).to_contain_text('只读示意');expect(page.locator('#preview')).not_to_be_visible();expect(page.locator('#status')).to_have_text('实时同步')
        api('/api/rounds',dict(document=api('/example.json')));submit('r1',{'A1':'keep','A2':'alt','B1':'keep','B2':'no'})
        expect(page.locator('#source')).to_contain_text('3 项已确认');expect(page.locator('#dag .node')).to_have_count(3)
        page.click('[data-node="B1"] summary');page.check('[data-node="B1"] input[value="A1"]');page.check('[data-node="B1"] input[value="A2"]')
        expect(page.locator('#dag .layer')).to_have_count(2);expect(page.locator('#dag path[data-to="B1"]')).to_have_count(2)
        page.check('[data-node="A1"] input[value="B1"]');expect(page.locator('#cycle')).to_contain_text('循环依赖');expect(page.locator('#preview')).to_be_disabled();page.uncheck('[data-node="A1"] input[value="B1"]')
        page.fill('[data-node="A1"] input[name=resource]','Build');page.click('[data-node="A2"] summary');page.fill('[data-node="A2"] input[name=resource]','build')
        page.click('#preview');expect(page.locator('#summary')).to_contain_text('共用 build');expect(page.locator('#schedule')).to_be_disabled();page.check('#confirmed');expect(page.locator('#schedule')).to_be_enabled();page.fill('#timeout','20');expect(page.locator('#previewCard')).not_to_be_visible()
        assert 'graphSchedule' not in calls
        page.click('#preview');page.check('#confirmed');page.click('#schedule');n=lambda id:page.locator('#liveDag [data-id="'+id+'"]')
        expect(n('A1')).to_have_attribute('data-state','review',timeout=13000);expect(n('A2')).to_contain_text('等待资源');expect(n('B1')).to_have_attribute('data-state','waiting');expect(page.locator('#editor')).not_to_be_visible()
        if os.getenv('DESK34_CAPTURE')=='yes':
            page.evaluate('window.scrollTo(0,0)');page.screenshot(path='inspect33.png',full_page=True)
        count=len(calls);page.wait_for_timeout(1700);assert len(calls)==count,('idle polling',calls)
        link=n('A1').locator('a[href*="job-"]').get_attribute('href');revision=link.split('/')[-1]
        api('/internal/desk',dict(action='attach',project='river',revision=revision,item='C1',name='proof.log',data='YQ==',confirmed=True));submit(revision,{'C1':'keep'})
        expect(n('A1')).to_have_attribute('data-state','done');expect(n('A2')).to_have_attribute('data-state','review',timeout=13000)
        page.set_viewport_size({'width':375,'height':820});assert page.evaluate('document.documentElement.scrollWidth-innerWidth')==0
        n('A2').locator('[data-ticket]').click();expect(n('B1')).to_have_attribute('data-state','blocked');expect(n('A2')).to_have_attribute('data-state','cancelled');expect(page.locator('#cancelGraph')).to_be_disabled()
        page.reload();expect(n('B1')).to_have_attribute('data-state','blocked');assert not errors,errors
        print('PASS UI: live proposal, 3 authorized nodes, SVG arrows, cycle check, edit invalidation, SSE release, zero idle polling, cancellation, history, mobile');browser.close()
finally:
    p.terminate();p.wait();shutil.rmtree(d,ignore_errors=True)
