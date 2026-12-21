"""Only intentionally public training logins and local synthetic pages.

No direct requests to login endpoints, clicks on Login or reading input values.
"""
from urllib.parse import urlsplit
import time
from session_e2e import LOGIN, BODY
from defaults_e2e import DEFAULT_DELAY

# Each public practice site documents its demonstration identity on the page.
SITES = [
    ('local-required', 'https://required.example.test', '/login', 'qa-local', 'FakeTestOnly#01', '/auth'),
    ('local-optional', 'https://optional.example.test', '/login', 'qa-local', 'FakeTestOnly#02', '/auth'),
    ('internet', 'https://the-internet.herokuapp.com', '/login', 'tomsmith', 'SuperSecretPassword!', '/secure'),
    ('quotes', 'https://quotes.toscrape.com', '/login', 'qa_sample_001', 'SyntheticOnly_4QA!', '/'),
    ('cura', 'https://katalon-demo-cura.herokuapp.com', '/profile.php#login', 'John Doe', 'ThisIsNotAPassword', '/'),
    ('expand', 'https://practice.expandtesting.com', '/login', 'practice', 'SuperSecretPassword!', '/secure'),
]

def test_site(ctx, demo, enable):
    label, origin, path, _, _, goal = demo
    local=label.startswith('local-')
    result={'status':'setup', 'posts':0, 'success':False}
    page=ctx.new_page()
    start=time.monotonic()
    def record(request):
        if request.method=='POST' and request.is_navigation_request() and request.frame==page.main_frame:
            result['posts']+=1
            result.setdefault('first_post_ms',int(1000*(time.monotonic()-start)))
            result['same_origin']=request.url.startswith(origin+'/')
    page.on('request',record)
    if local:
        def fixture(route):
            request=route.request
            if request.method=='POST' and request.url==origin+'/auth':
                route.fulfill(content_type='text/html',body='<h1>Success</h1><a href="/logout">Logout</a>')
            elif request.url==origin+path and request.method=='GET':
                form=LOGIN.split('<script>')[0]
                if label=='local-optional':
                    form=form.replace(' required','')
                route.fulfill(content_type='text/html; charset=utf-8',body=BODY+form+'</body>')
            else:
                route.abort()
        page.route("**/*",fixture)
    try:
        result['status']='navigation'
        response=page.goto(origin+path,wait_until='domcontentloaded',timeout=20000)
        result['http']=response.status
        if response.status>=400 or not page.url.startswith(origin+'/'):
            return result
        result['status']='form'
        page.locator('input[type=password]').first.wait_for(timeout=6000)
        result['status']='permission'
        if not enable(page,origin,login=False,renew=True):
            return result
        # Activate only the login switch. Reload to include document-start signals.
        result['status']='activation'
        page.bring_to_front()
        result['delay']=0 if label=='local-required' else DEFAULT_DELAY
        if not enable(page,origin,login=True,renew=False,delay=result['delay']):
            return result
        if not result['posts']:
            start=time.monotonic()
            page.reload(wait_until='domcontentloaded',timeout=20000)
        result['status']='observation'
        page.wait_for_timeout(3300)
        if not result['posts']:
            result['before']=probe(page)
            # One keyboard focus move, without clicking login or selecting a password.
            result['tab_ms']=int(1000*(time.monotonic()-start))
            page.keyboard.press("Tab")
            result['interaction']='Tab'
            page.wait_for_timeout(360)
            if not result['posts'] and label=='expand':
                # Realistic user scroll only. Never click Login or dismiss overlays.
                box=page.locator('input[type=password]').first.bounding_box()
                if box and box['y']>page.evaluate('innerHeight')*0.6:
                    page.mouse.wheel(0,int(box['y']-page.evaluate('innerHeight')*0.48))
                    result['interaction']='Tab + scroll'
            page.wait_for_timeout(4900)
        if not result['posts']:
            result['after']=probe(page)
            result['form']=page.evaluate("""() => {
              const pw=document.querySelector('input[type=password]'), f=pw?.form;
              if(!f) return null;
              return {
                method:f.method, same:new URL(f.action).origin===location.origin,
                noValidate:f.noValidate,valid:f.matches(':valid'),
                challenge:!!document.querySelector('[id*=captcha i],[class*=captcha i],.login-error:not(:empty),[role=alert]:not(:empty),[aria-invalid=true]'),
                elements:[...f.elements].slice(0,12).map(n=>{
                  const b=n.getBoundingClientRect(), hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
                  return [n.type,n.disabled,!!n.readOnly,n.contains(hit),n.localName==='button' && /^log\\s*in$|^sign\\s*in$/i.test(n.innerText.trim()),!!n.name];
                })
              }
            }""")
            result['status']='no-submit'
            # Independently require proof of an explicit new-password marker
            # AND native filling. A blocked case never counts as a login.
            if (result['before']['new_password'] and result['after']['new_password']
                and result['before']['both_filled'] and result['after']['both_filled']
                and result['posts']==0):
                result['status']='new-password-blocked'
            return result
        for _ in range(18):
            page.wait_for_timeout(400)
            here=urlsplit(page.url)
            if page.url.startswith(origin+'/') and here.path.rstrip('/')==goal.rstrip('/'):
                if label=='cura':
                    success=here.fragment=='appointment' and page.locator('#appointment').first.is_visible()
                else:
                    success=page.locator('a[href*="logout" i],button:has-text("Logout")').first.is_visible()
                if success:
                    result['success']=result['posts']==1 and result['same_origin']
                    result['status']='verified' if result['success'] else 'unexpected-post'
                    break
        if not result['success']:
            result['status']='post-unverified'
        if local and result['success']:
            page.goto(origin+path,wait_until='load')
            page.keyboard.press("Tab")
            page.wait_for_timeout(4000)
            result['no_repeat']=result['posts']==1
        return result
    except Exception as exc:
        result['error']=type(exc).__name__
        return result
    finally:
        page.close()

def probe(page):
    return page.evaluate("""() => ({
      focused: document.hasFocus(),
      new_password: !!document.querySelector('input[type=password][autocomplete~="new-password" i]'),
      both_filled: !!document.querySelector('input[type=password]:autofill') &&
                   !!document.querySelector('input[type=text]:autofill,input[type=email]:autofill'),
      fields:[...document.querySelectorAll('input')].filter(e=>['email','text','password','tel'].includes(e.type))
      .slice(0,6).map(e=>[e.type,e.matches(':autofill'),e.matches(':valid'),e.required]),
      submit:document.querySelectorAll('button[type=submit],input[type=submit]').length,
      post:document.querySelectorAll('form[method=post i]').length
    })""")
