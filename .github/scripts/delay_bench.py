"""Offline Chrome timing trial. Route every page request to a local fixture.

No public websites, real profiles, field values, screenshots or request bodies.
Exercise the exact packaged extension, with a fresh guard per independent run.
"""
import json, os, sys, tempfile, zipfile
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests"))
from browser import add_demo, grant, sync_playwright
from defaults_e2e import DEFAULT_DELAY
from session_e2e import BODY, LOGIN

HOST = 'https://timing.example.test'
GOOD = ('required','optional','disabled','initializing')
LATE = ('route','intent','heading')

def fixture(label):
    form = LOGIN.split('<script>')[0]
    if label == 'optional':
        form = form.replace(' required','')
    if label == 'disabled':
        form = form.replace('<button ', '<button disabled ')
    return BODY + '<h1>登录</h1>' + form + """
<script>
const scenario = MODE;
const form = document.querySelector('form'), button = document.querySelector('button');
const valid = () => document.hasFocus() && !document.hidden &&
  document.querySelectorAll('input:autofill:valid').length === 2;
let start = null, ready = scenario !== 'initializing', changed = false;
window.trial = {count:0, firstMs:null, early:false, committed:false, beforeTab:false};
sessionStorage.removeItem('trial');
addEventListener('keydown', e => {
  if (!e.isTrusted || e.key !== 'Tab' || start !== null) return;
  start = performance.now();
  if (scenario === 'disabled') setTimeout(() => button.disabled=false, 650);
  if (scenario === 'initializing') setTimeout(() => ready=true, 450);
  setTimeout(() => {
    if (scenario === 'route') form.action='/transfer';
    if (scenario === 'intent') form.insertAdjacentHTML('beforeend','<input type="hidden" name="intent" value="pay">');
    if (scenario === 'heading') document.querySelector('h1').innerText='确认删除账户';
    changed = true;
  },450);
}, true);
form.addEventListener('submit', e => {
  trial.count++;
  if (trial.count===1) {
    trial.beforeTab = start === null;
    trial.firstMs = start === null ? null : Math.round(performance.now()-start);
    trial.early = !ready;
    trial.committed = valid() && e.submitter===button;
  }
  // Never dispatch a risk probe to any destination, even to the local handler.
  if (['route','intent','heading'].includes(scenario) || !ready || !trial.committed || trial.count!==1)
    return e.preventDefault();
  sessionStorage.setItem('trial',JSON.stringify(trial));
});
</script></body></html>""".replace('MODE', json.dumps(label))


def run(ctx):
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    popup = ctx.new_page()
    popup.goto(worker.url.replace('worker.js','popup.html'))
    popup.locator('#state[data-mode="off"]').wait_for()
    manager=ctx.new_page()
    add_demo(manager, HOST,'synthetic', 'Synthetic-Bench-4!')
    manager.close()
    assert grant(popup,HOST)
    page=ctx.new_page()
    page.set_default_timeout(5000)
    entries=[]
    bad=[]
    posts=[]
    def route(r):
        req=r.request
        if req.resource_type=='document' and req.frame==page.main_frame:
            if req.url==HOST+'/ready' and req.method=='GET':
                return r.fulfill(content_type='text/html',body='<title>Ready</title>')
            if req.url==HOST+'/login' and req.method=='GET':
                return r.fulfill(content_type='text/html; charset=utf-8',body=fixture(label),
                                 headers={'Cache-Control':'no-store'})
            if req.url==HOST+'/auth' and req.method=='POST' and label in GOOD:
                posts.append(label)
                return r.fulfill(content_type='text/html',body='<h1 id="success">OK</h1>')
        bad.append(label)
        r.abort()

    page.route("**/*",route)
    page.bring_to_front()
    for rep, order in enumerate(((0,1,2,3),(3,2,1,0)),1):
        for delay in order:
            for label in GOOD + LATE:
                page.goto(HOST+'/ready')
                assert popup.evaluate("""async ([origin,delay]) => {
                    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
                    // Between independent trials only. Never clear a live page's cooldown.
                    await chrome.storage.session.remove('guard.'+origin);
                    return (await chrome.runtime.sendMessage({op:'set',origin,tabId:tab.id,
                        login:true,renew:false,delay})).ok;
                }""",[HOST,delay])
                posts.clear()
                page.goto(HOST+'/login')
                page.wait_for_timeout(400)
                if not posts:
                    page.keyboard.press('Tab')
                if label in GOOD:
                    page.wait_for_function("""() => document.querySelector('#success') ||
                            window.trial?.early""",timeout=delay*1000+3500)
                    if posts:
                        page.locator('#success').wait_for()
                        result=page.evaluate("JSON.parse(sessionStorage.getItem('trial'))")
                    else:
                        result=page.evaluate('window.trial')
                    assert result and result['committed'] and result['count']==1
                    accepted=posts==[label] and page.url==HOST+'/auth'
                else:
                    page.wait_for_function("() => valid() && changed")
                    page.wait_for_timeout(1000*delay+500)
                    assert page.evaluate('valid()') and not posts
                    result=page.evaluate('window.trial')
                    accepted=False
                row=dict(rep=rep,delay=delay,case=label,accepted=accepted,**result)
                entries.append(row)
                print('BENCH',json.dumps(row))
                (ROOT/'out/bench.json').write_text(json.dumps(entries,indent=2))
    assert not bad and len(entries)==56
    for delay in range(4):
        good=[r for r in entries if r['delay']==delay and r['case'] in GOOD]
        risk=[r for r in entries if r['delay']==delay and r['case'] in LATE]
        times=[r['firstMs'] for r in good if r['accepted'] and r['firstMs'] is not None]
        summary={'delay':delay,'positive':len(good),'accepted':sum(r['accepted'] for r in good),
                 'negative':len(risk),'unsafe':sum(bool(r['count']) for r in risk),
                 'duplicates':sum(r['count']>1 for r in good+risk),
                 'medianMs':median(times) if times else None}
        print('SUMMARY',json.dumps(summary))
        if delay==DEFAULT_DELAY:
            assert summary['accepted']==len(good) and not summary['unsafe'] and not summary['duplicates']


if __name__=='__main__':
    (ROOT/'out').mkdir(exist_ok=True)
    version=json.loads((ROOT/'extension/manifest.json').read_text())['version']
    with tempfile.TemporaryDirectory() as d, sync_playwright() as pw:
        ext=Path(d)/'unpacked'
        with zipfile.ZipFile(ROOT/'dist'/f'Qingxu-{version}.zip') as z:
            for file in z.namelist():
                assert (ROOT/'extension'/file).read_bytes()==z.read(file)
            z.extractall(ext)
        ctx=pw.chromium.launch_persistent_context(str(Path(d)/'profile'),executable_path=os.environ['CFT'],
            headless=False,no_viewport=True,ignore_default_args=['--disable-extensions'],
            args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}',
                  '--lang=en-US','--window-size=1320,970','--window-position=0,0'])
        try:
            print('VERSION',ctx.browser.version,version)
            run(ctx)
        finally:
            ctx.close()
