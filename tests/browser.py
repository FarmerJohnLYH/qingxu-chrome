"""Chrome for Testing only. No account sync, existing profile or user data."""
import os, pathlib, tempfile, zipfile, json, subprocess, csv, io, time, sys
from playwright.sync_api import sync_playwright
from PIL import ImageGrab

root = pathlib.Path(__file__).resolve().parents[1]
results = {}
def record(key, value):
    results[key] = value
    (root/'out/results.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print('QA', key, json.dumps(value, ensure_ascii=False))

def add_demo(manager, origin, name, sample):
    manager.bring_to_front()
    manager.goto("chrome://password-manager/passwords")
    manager.wait_for_timeout(500)
    manager.get_by_role('button', name='Add', exact=True).first.click(timeout=4500)
    manager.wait_for_timeout(350)
    dialog = manager.locator('add-password-dialog')
    fields = dialog.locator('input:visible')
    print('Field types',fields.evaluate_all('(els)=>els.map(e=>e.type)'))
    assert fields.count() == 3
    for i, item in enumerate((origin, name, sample)):
        fields.nth(i).fill(item)
    manager.wait_for_timeout(500)
    dialog.get_by_role('button',name='Save',exact=True).click(timeout=3500)
    dialog.wait_for(state='hidden',timeout=3500)
    manager.wait_for_timeout(500)

def grant(popup, origin):
    popup.bring_to_front()
    popup.evaluate("""o=>{window.grant=null;
      chrome.permissions.request({origins:[o+'/*']}).then(x=>window.grant=x,()=>window.grant=false)}""",origin)
    popup.wait_for_timeout(750)
    if popup.evaluate("window.grant") is None:
        # Only the extension page and its native consent sheet are foreground here.
        im = ImageGrab.grab()
        buf = io.BytesIO()
        im.save(buf,format='PNG')
        data = subprocess.check_output(['tesseract','stdin','stdout','--psm','11','tsv'],input=buf.getvalue()).decode()
        words = [w for w in csv.DictReader(io.StringIO(data), delimiter='\t',quoting=csv.QUOTE_NONE) if w['text'].strip()]

        matches = [w for w in words if w['text'].lower() == 'allow']
        if len(matches) == 1:
            w = matches[0]
            pos = [str(int(w[k])+int(w[d])//2) for k,d in [('left','width'), ('top','height')]]
            subprocess.run(['xdotool','mousemove',*pos,'click','1'],check=True)
        else:
            subprocess.run(['xdotool','key','Escape'],check=True)
        popup.wait_for_timeout(450)
    return popup.evaluate("window.grant===true")

def test_action(ctx, popup, grant_site):
    """Open the installed action popup over a real HTTPS tab, not a preview."""
    origin = 'https://action.example.test'
    page = ctx.new_page()
    checks = {'grant':False,'opened':False,'site':False,'switches':False,'saved':False}
    view = "() => chrome.extension.getViews({type:'popup'})[0]"
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<h1>Fixture</h1>'))
    try:
        page.goto(origin+'/login/')
        checks['grant'] = grant_site(popup,origin)
        if not checks['grant']: return checks
        page.bring_to_front()
        popup.evaluate("async () => {await chrome.action.openPopup()}")
        popup.wait_for_function(f"() => ({view})()?.document.querySelector('#state[data-mode]')",polling=80)
        checks['opened'] = True
        checks['site'],checks['switches'] = popup.evaluate(f"""() => {{
          const d = ({view})().document;
          return [d.getElementById('host').textContent === 'action.example.test',
                  ['login','renew'].every(id => !d.getElementById(id).disabled)];
        }}""")
        # permissions.request requires a real user gesture in the action view.
        # DOM click() from the separate test tab does not activate that view.
        popup.evaluate(f"() => ({view})().document.getElementById('login').focus()")
        popup.wait_for_function(f"""() => {{
          const d = ({view})()?.document;
          return d?.hasFocus() && d.activeElement?.id === 'login';
        }}""",polling=80)
        subprocess.run(['xdotool','key','space'],check=True)
        popup.wait_for_function(f"""() => ({view})()?.document
          .querySelector('#login[aria-checked="true"]:enabled')""",polling=80)
        checks['saved'] = popup.evaluate("""async origin =>
            (await chrome.storage.local.get('sites')).sites?.[origin]?.login === true""",origin)
    except Exception as exc:
        print('Action popup',type(exc).__name__, str(exc).splitlines()[0][:150])
        print('Action state',popup.evaluate(f"""async origin => {{
            const d = ({view})()?.document;
            return {{view:!!d, focus:d?.hasFocus(), active:d?.activeElement?.id,
                mode:d?.getElementById('state')?.dataset.mode, hint:d?.getElementById('hint')?.textContent,
                error:d?.getElementById('error')?.textContent, disabled:d?.getElementById('login')?.disabled,
                stored:(await chrome.storage.local.get('sites')).sites?.[origin]?.login === true}};
        }}""",origin))
    finally:
        popup.evaluate(f"() => ({view})()?.close()")
        page.close()
        popup.evaluate("origin => chrome.runtime.sendMessage({op:'remove',origin})",origin)
    return checks

def main(ctx):
    ctx.set_default_timeout(5000)
    if ctx.service_workers:
        popup_url=ctx.service_workers[0].url.replace('worker.js','popup.html')
    else:
        registry=ctx.new_page()
        registry.goto('chrome://extensions/')
        item=registry.locator('extensions-item').filter(has_text='轻续').first
        ext_id=item.get_attribute('id',timeout=15000)
        popup_url=f'chrome-extension://{ext_id}/popup.html'
        registry.close()
    record('browser',ctx.browser.version)
    dom=ctx.pages[0]
    dom.goto((root/'out/dom/dom.html').as_uri())
    dom.bring_to_front()
    dom.evaluate("document.querySelector('#run').click()")
    dom.wait_for_function("document.querySelector('#summary').textContent.startsWith('完成')",timeout=30000,polling=100)
    record('matrix',dom.locator('#summary').inner_text())
    record('failures',dom.locator('#results li.bad').all_text_contents())
    results['cases']=dom.locator('#results li').all_text_contents()
    public = os.environ.get("SUITE")=="public"
    if not public:
        import popup_e2e
        record('popup',popup_e2e.run(ctx,root/'out/preview'))
    # Keep one tab open.
    popup = ctx.new_page()
    popup.goto(popup_url)
    popup.bring_to_front()
    record('no-grants',popup.evaluate("async()=>!(await chrome.permissions.getAll()).origins.length"))
    from sites import test_site, SITES
    from session_e2e import run
    import danger_e2e, gerrit_e2e
    trials = SITES[2:] if public else SITES[:2]
    def enable(page, origin, login=True, renew=True, delay=3):
        if not popup.evaluate("o=>chrome.permissions.contains({origins:[o+'/*']})",origin):
            if not grant(popup,origin):
                return False
        page.bring_to_front()
        return popup.evaluate("""async ([origin,login,renew,delay])=>{
           const [t]=await chrome.tabs.query({currentWindow:true,active:true});
           const reply=await chrome.runtime.sendMessage({op:'set',origin,tabId:t.id,login,renew,delay});
           return reply?.ok===true;
        }""",[origin,login,renew,delay])
    manager = ctx.new_page()
    ready=[]
    if not public:
        add_demo(manager, danger_e2e.ORIGIN, 'test_user', 'Synthetic-Example-3!')
        add_demo(manager, gerrit_e2e.ORIGIN, 'test_user', 'Synthetic-Example-3!')
    for demo in trials:
        try:
            add_demo(manager, demo[1], demo[3], demo[4])
            ready.append(demo)
        except Exception as e:
            print('Manager controls',manager.locator('cr-button:visible, button:visible, input:visible').evaluate_all('(els)=>els.map(e=>[e.id,e.type])').__str__()[:700])
            print('Manager error',type(e).__name__,e.__traceback__.tb_next.tb_lineno)
            break
    record('saved',len(ready))
    manager.close()
    if not public:
        record('action',test_action(ctx,popup,grant))
        record('gerrit',gerrit_e2e.run(ctx,popup,enable))
        record('session',run(ctx,popup,enable))
        record('risk',danger_e2e.run(ctx,popup,enable))
    for demo in ready:
        record(demo[0],test_site(ctx,demo,enable))
    assert not results['failures'] and results['no-grants']
    if not public:
        assert all(results['action'].values()) and all(results['gerrit'].values())
        assert all(results['session'].values()) and all(results['popup'].values()) and all(results['risk'].values())
        assert all(results[d[0]].get('no_repeat') for d in ready)
    assert len(ready)==len(trials)
    if public:
        record('site_logins',sum(results[d[0]]['success'] for d in trials))
        # Expand Testing explicitly declares a new password. Require abstention
        # whenever that signal is present. Keep the four-site metric separate.
        for d in trials:
            trial=results[d[0]]
            if d[0]=='expand' and trial.get('before',{}).get('new_password'):
                assert trial['status']=='new-password-blocked' and not trial['success']
            else:
                assert trial['success']
    else:
        assert all(results[d[0]]['success'] for d in ready)

if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as d, sync_playwright() as pw:
        ext=pathlib.Path(d)/'release'
        with zipfile.ZipFile(root/('Qingxu-'+json.loads((root/'extension/manifest.json').read_text())['version']+'.zip')) as z: z.extractall(ext)
        ctx=pw.chromium.launch_persistent_context(str(pathlib.Path(d)/'profile'),
            executable_path=os.environ['CFT'],headless=False,no_viewport=True,
            ignore_default_args=['--disable-extensions'],
            args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}',
                  '--lang=en-US','--window-size=1320,970','--window-position=0,0'])
        try:
            main(ctx)
        finally:
            ctx.close()
