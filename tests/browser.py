"""Chrome for Testing only. No account sync, existing profile or user data."""
import os, pathlib, tempfile, zipfile, json, subprocess, csv, io, time, sys
from playwright.sync_api import sync_playwright
from PIL import ImageGrab
from defaults_e2e import DEFAULT_DELAY

root = pathlib.Path(__file__).resolve().parents[1]
results = {}
def record(key, value):
    results[key] = value
    (root/'out/results.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print('QA', key, json.dumps(value, ensure_ascii=False))

def add_demo(manager, origin, name, sample):
    manager.bring_to_front()
    manager.goto("chrome://password-manager/passwords")
    # Address the native control directly even when Chrome varies its label.
    add = manager.locator('#addPasswordButton:visible')
    add.or_(manager.get_by_role('button',name='Add',exact=True)).first.click(timeout=10000)
    dialog = manager.locator('add-password-dialog')
    fields = dialog.locator('input:visible')
    fields.nth(2).wait_for(state='visible', timeout=5000)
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
        answer_permission(popup)
    return popup.evaluate("window.grant===true")


def answer_permission(popup, *, deny=False):
    """Answer the pending Chrome host consent sheet in the disposable profile."""
    if deny:
        subprocess.run(['xdotool','key','Escape'],check=True)
    else:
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

def activate_from_action(page, popup, origin, both=False):
    """Enable login from the installed toolbar popup on the prefilled tab."""
    checks = {'grant':False,'opened':False,'site':False,'switches':False,'saved':False}
    view = "() => chrome.extension.getViews({type:'popup'})[0]"
    try:
        checks['grant'] = grant(popup,origin)
        if not checks['grant']: return checks
        page.bring_to_front()
        popup.evaluate("async () => {await chrome.action.openPopup()}")
        popup.wait_for_function(f"() => ({view})()?.document.querySelector('#state[data-mode]')",polling=80)
        checks['opened'] = True
        checks['site'],checks['switches'] = popup.evaluate(f"""origin => {{
          const d = ({view})().document;
          return [d.getElementById('host').textContent === new URL(origin).host,
                  ['login','renew'].every(id => !d.getElementById(id).disabled)];
        }}""",origin)
        # permissions.request requires a real user gesture in the action view.
        # DOM click() from the separate test tab does not activate that view.
        for key in (['login','renew'] if both else ['login']):
            popup.evaluate(f"key => ({view})().document.getElementById(key).focus()",key)
            popup.wait_for_function(f"""key => {{
              const d = ({view})()?.document;
              return d?.hasFocus() && d.activeElement?.id === key;
            }}""",arg=key,polling=80)
            subprocess.run(['xdotool','key','space'],check=True)
            popup.wait_for_function(f"""key => ({view})()?.document
              .querySelector('#' + key + '[aria-checked="true"]:enabled')""",arg=key,polling=80)
        checks['saved'] = popup.evaluate("""async ([origin,both,delay]) => {
            const saved = (await chrome.storage.local.get('sites')).sites?.[origin];
            return saved?.login === true && saved?.renew === both && saved.delay === delay;
        }""",[origin,both,DEFAULT_DELAY])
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
    return checks

def job_parameters(ctx, popup):
    """Non-login job view: settings must still work without acting on the page."""
    origin = 'https://build.example.test'
    page = ctx.new_page()
    page.route('**/*',lambda r: r.fulfill(content_type='text/html',
        body='<title>Build parameters</title><h1>Parameters</h1><button>Build</button>'))
    try:
        page.goto(origin + '/job/example/42/parameters/')
        result = activate_from_action(page,popup,origin,both=True)
        result['listed'] = popup.evaluate("""async origin => {
            const reply = await chrome.runtime.sendMessage({op:'list'});
            return reply?.ok === true && reply.rows.some(r =>
                r.origin === origin && r.login && r.renew && !r.paused);
        }""",origin)
        return result
    finally:
        page.close()
        popup.evaluate("origin => chrome.runtime.sendMessage({op:'remove',origin})",origin)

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
    record('delay_comparison', dom.evaluate('window.delayComparison'))
    record('matrix',dom.locator('#summary').inner_text())
    record('failures',dom.locator('#results li.bad').all_text_contents())
    results['cases']=dom.locator('#results li').all_text_contents()
    public = os.environ.get("SUITE")=="public"
    if not public:
        import popup_e2e
        record('popup',popup_e2e.run(ctx,root/'out/preview'))
        # Only render synthetic preview data, before adding any test logins.
        if os.environ.get("SUITE") == "offline":
            preview = ctx.new_page()
            preview.goto((root/'out/preview/allsites.html').as_uri())
            preview.locator('#allLogin[aria-checked="true"]').wait_for()
            preview.locator('body').screenshot(path=str(root/'out/allsites.png'))
            preview.close()
    # Keep one tab open.
    popup = ctx.new_page()
    popup.goto(popup_url)
    popup.bring_to_front()
    popup.locator('#state[data-mode="off"]').wait_for()
    assert popup.locator('#retry').is_hidden()
    record('storage',popup.evaluate("""async () => {
      const reply = await chrome.runtime.sendMessage({op:'list'});
      return {local_protection:typeof chrome.storage.local.setAccessLevel,
              worker_ok:reply?.ok === true && Array.isArray(reply.rows) && !reply.rows.length};
    }"""))
    assert results['storage']['worker_ok']
    if os.environ.get('SUITE') == 'chrome139':
        assert ctx.browser.version.startswith("139.") and results['storage']['local_protection']=='undefined'
    record('no-grants',popup.evaluate("async()=>!(await chrome.permissions.getAll()).origins.length"))
    from sites import test_site, SITES
    from session_e2e import run
    import danger_e2e, gerrit_e2e, defaults_e2e
    trials = SITES[2:] if public else SITES[:2]
    def enable(page, origin, login=True, renew=True, delay=DEFAULT_DELAY):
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
        for site in defaults_e2e.ORIGINS:
            add_demo(manager, site, 'qa-sample', 'OnlyForFixtures#79')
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
        record('job_parameters',job_parameters(ctx,popup))
        def enable_from_toolbar(page, origin):
            checks = activate_from_action(page, popup, origin)
            record('action', checks)
            return all(checks.values())
        record('gerrit',gerrit_e2e.run(ctx,popup,enable,enable_from_toolbar))
        record('session',run(ctx,popup,enable))
        record('risk',danger_e2e.run(ctx,popup,enable))
    for demo in ready:
        record(demo[0],test_site(ctx,demo,enable))
    assert not results['failures'] and results['no-grants']
    if not public:
        assert all(results['job_parameters'].values())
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
        # Last in the isolated suite. Do not grant wildcard access for public sites.
        record('defaults',defaults_e2e.run(ctx,popup,answer_permission))
        assert all(results['defaults'].values())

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
