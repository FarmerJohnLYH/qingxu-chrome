"""Chrome's real optional host prompt and autofill, using only local fixtures."""
from session_e2e import BODY, LOGIN

ORIGINS = tuple(f'https://defaults-{label}.example.test' for label in ('one','two','three'))
PATTERN = 'https://*/*'


def run(ctx, popup, answer_permission):
    page = ctx.new_page()
    page.set_default_timeout(6500)
    checks = dict.fromkeys((
        'reject_without_permission', 'cancel_prompt', 'one_wildcard_grant',
        'independent_renew', 'enabled', 'first_origin', 'no_history',
        'excluded_origin', 'second_origin', 'no_individual_grants',
        'wildcard_released', 'new_origin_off', 'no_unexpected_requests',
    ), False)
    posts = []
    unexpected = False
    phase = 'setup'

    def fixture(route):
        nonlocal unexpected
        req = route.request
        if req.resource_type == 'document' and req.frame == page.main_frame:
            for site in ORIGINS:
                if req.method == 'GET' and req.url == site + '/ready':
                    return route.fulfill(content_type='text/html',body='<h1>Ready</h1>')
                if req.method == 'GET' and req.url == site + '/login':
                    return route.fulfill(content_type='text/html; charset=utf-8',
                                         body=BODY + LOGIN.split('<script>')[0] + '</body>')
                if req.method == 'POST' and req.url == site + '/auth':
                    posts.append(site)
                    return route.fulfill(content_type='text/html',body='<h1 id="success">OK</h1>')
        unexpected = True
        route.abort()

    def send(op, **params):
        return popup.evaluate("m => chrome.runtime.sendMessage(m)",dict(op=op,**params))

    def permissions():
        return popup.evaluate("async () => (await chrome.permissions.getAll()).origins")

    def login(site, expect):
        before = len(posts)
        page.bring_to_front()
        page.goto(site + '/login')
        page.wait_for_timeout(500)
        page.keyboard.press('Tab')
        # Every negative control must really have committed both fields.
        page.wait_for_function("""() => document.hasFocus() && !document.hidden &&
            !!document.querySelector('#account:autofill:valid') &&
            !!document.querySelector('#secret:autofill:valid')""")
        if expect:
            page.locator('#success').wait_for()
            return posts[before:] == [site] and page.url == site + '/auth'
        page.wait_for_timeout(4350)
        return len(posts) == before and page.url == site + '/login'

    page.route('**/*',fixture)
    first, second, third = ORIGINS
    try:
        # Remove earlier demo rules before testing wildcard-only operation.
        for row in send('list')['rows']:
            send('remove',origin=row['origin'])
        assert not permissions()
        checks['reject_without_permission'] = not send('defaults',login=True,renew=False)['ok']
        phase = 'cancel'
        popup.bring_to_front()
        popup.reload()
        popup.locator('#sites:enabled').click()
        toggle = popup.locator('#allLogin')
        toggle.click()
        popup.wait_for_timeout(750)
        assert toggle.is_disabled()
        answer_permission(popup,deny=True)
        popup.locator('#allLogin:enabled[aria-checked="false"]').wait_for()
        checks['cancel_prompt'] = (popup.locator('#error').is_visible() and not permissions()
                                   and not send('list').get('defaults'))
        phase = 'grant'
        toggle.click()
        popup.wait_for_timeout(750)
        assert toggle.is_disabled()
        answer_permission(popup)
        popup.locator('#allLogin:enabled[aria-checked="true"]').wait_for()
        checks['one_wildcard_grant'] = permissions() == [PATTERN]
        checks['enabled'] = send('list')['defaults'] == {'login':True,'renew':False,'delay':3}
        phase = 'renew'
        for state in ('true','false'):
            popup.locator('#allRenew').click()
            popup.locator(f'#allRenew:enabled[aria-checked="{state}"]').wait_for()
        checks['independent_renew'] = (permissions() == [PATTERN] and
                                        send('list')['defaults'] == {'login':True,'renew':False,'delay':3})
        popup.locator('#home').click()
        phase = 'first'
        checks['first_origin'] = login(first, True)
        checks['no_history'] = not send('list')['rows']
        # Exclude BEFORE this origin has ever had a chance to consume a claim.
        phase = 'exclude'
        page.goto(second + '/ready')
        tab_id = popup.evaluate("async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0].id")
        checks['excluded_origin'] = (send('set',origin=second,tabId=tab_id,login=False,renew=False,delay=3)['ok']
                                     and login(second, False))
        page.goto(second + '/ready')
        phase = 'restore'
        checks['second_origin'] = send('remove',origin=second)['ok'] and login(second, True)
        checks['no_individual_grants'] = permissions() == [PATTERN] and not send('list')['rows']
        phase = 'disable'
        popup.bring_to_front()
        popup.reload()
        popup.locator('#sites:enabled').click()
        popup.locator('#allLogin:enabled[aria-checked="true"]').click()
        popup.locator('#allLogin:enabled[aria-checked="false"]').wait_for()
        checks['wildcard_released'] = not permissions() and not send('list').get('defaults')
        popup.locator('#home').click()
        # A fresh third origin avoids false passes from a prior login cooldown.
        checks['new_origin_off'] = login(third,False)
        checks['no_unexpected_requests'] = not unexpected and posts == [first,second]
    except Exception as exc:
        print('Defaults regression',phase,type(exc).__name__,'POST count',len(posts))
    finally:
        page.close()
        # Even an interrupted test must not leave a wildcard grant behind.
        try:
            if send('list').get('defaults'):
                send('defaults',login=False,renew=False)
        finally:
            popup.evaluate("""async () => {
                const origins = (await chrome.permissions.getAll()).origins;
                if (origins.length) await chrome.permissions.remove({origins});
            }""")
    return checks
