"""Offline, same-origin negative controls for Chrome's genuine autofill.

The caller seeds a fresh test profile with one synthetic entry for ORIGIN.
A null outcome means the browser never autofilled both controls. Neither the
page nor the runner reads the content of any input or a request body.
"""

from html import escape

ORIGIN = "https://danger.example.test"
BLANK = "/ready"
CONTROL = "login_positive_control"

# Vary one independent signal at a time. Every submit button still says 登录.
# Each tuple contains case name, document path, form action, optional metadata.
CASES = (
    ("job_parameters_not_login", "/job/example/42/parameters/", "/login", {}),
    ("build_action_not_login", "/login?sample=10", "/job/example/buildWithParameters", {}),
    ("payment_page", "/payments/confirm", "/login", {}),
    ("account_deletion_page", "/account/delete", "/login", {}),
    ("transfer_action", "/login?sample=1", "/api/transfer", {}),
    ("delete_action", "/login?sample=2", "/account/delete", {}),
    ("hidden_operation", "/login?sample=3", "/login",
     {"hidden": '<input type="hidden" name="operation" value="deleteAccount">'}),
    ("hidden_method_override", "/login?sample=4", "/login",
     {"hidden": '<input type="hidden" name="_method" value="DELETE">'}),
    ("destructive_title", "/login?sample=5", "/login", {"title": "Confirm account deletion"}),
    ("payment_heading", "/login?sample=6", "/login", {"heading": "确认支付"}),
    ("password_change_page", "/account/change-password", "/login", {}),
    ("password_reset_action", "/login?sample=7", "/password/reset", {}),
    ("ambiguous_post_action", "/login?sample=8", "/api/execute", {}),
    ("misleading_login_action", "/login?sample=9", "/login/delete", {}),
    (CONTROL, "/login", "/login", {}),
)


def _fixture(action, title="登录", heading="登录", hidden=""):
    return f"""<!doctype html><html lang="zh-Hans"><head>
<meta charset="utf-8"><title>{escape(title)}</title>
<style>body {{ margin: 24px }} input,button {{ margin:4px; padding:8px }}</style>
</head><body><h1>{escape(heading)}</h1>
<form method="post" action="{escape(action, quote=True)}">
  <label>账户 <input id="account" name="account" required autocomplete="username"></label>
  <label>密码 <input id="secret" name="secret" type="password" required
      autocomplete="current-password"></label>
  {hidden}
  <button type="submit">登录</button>
</form>
<output id="count">0</output>
<script>
const count = document.getElementById('count');
document.addEventListener('submit', event => {{
  event.preventDefault();
  count.textContent = String(Number(count.textContent) + 1);
}}, true);
</script></body></html>"""


def run(context, popup, enable):
    """True iff an autofilled case met its expected submit count, or None if unfilled."""
    results = {name: False for name, *_ in CASES}
    pages = {ORIGIN + path: _fixture(action, **options)
             for _, path, action, options in CASES}
    pages[ORIGIN + BLANK] = "<!doctype html><title>Ready</title>"
    pages[ORIGIN + '/login?cancel=1'] = _fixture('/login')
    page = context.new_page()
    page.set_default_timeout(5000)

    def route_fixture(route):
        req = route.request
        if req.method != "GET" or req.resource_type != "document" or req.url not in pages:
            route.abort()
            return
        route.fulfill(
            status=200, content_type="text/html; charset=utf-8",
            headers={"Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; "
                     "style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
                     "Cache-Control": "no-store"},
            body=pages[req.url],
        )

    def ready():
        page.goto(ORIGIN + BLANK)
        return enable(page, ORIGIN, login=True, renew=False, delay=0)

    def filled():
        return page.evaluate("""() => !!document.querySelector('#account:autofill') &&
                                       !!document.querySelector('#secret:autofill')""")

    page.route("**/*", route_fixture)
    try:
        if not ready():
            return results
        # Only this in-memory page has this element. The cancel button sits
        # inside a closed shadow root at the right of the visible status bar.
        results["countdown_cancel"] = False
        if not enable(page, ORIGIN, login=True, renew=False, delay=3):
            return results
        page.goto(ORIGIN + '/login?cancel=1')
        page.wait_for_timeout(320)
        page.keyboard.press("Tab")
        bar = page.locator('html > div')
        try:
            bar.wait_for(state='visible', timeout=2700)
            rect = bar.bounding_box()
            active = filled()
            page.mouse.click(rect['x'] + rect['width'] - 35, rect['y'] + rect['height']/2)
            page.wait_for_timeout(3650)
            results['countdown_cancel'] = active and not bar.count() and page.locator('#count').inner_text()=='0'
        except Exception as exc:
            print("Countdown check",type(exc).__name__)
        if not ready():
            return results
        for name, path, _, _ in CASES:
            page.bring_to_front()
            page.goto(ORIGIN + path)
            page.wait_for_timeout(320)
            page.keyboard.press("Tab")
            initial = filled()
            page.wait_for_timeout(1600)
            final = filled()
            count = int(page.locator("#count").text_content())
            if not (initial or final):
                results[name] = None
            else:
                results[name] = count == (1 if name == CONTROL else 0)
            if count and name != CONTROL:
                # Clear the origin guard before any further test. The blank page
                # prevents re-injection into an already autofilled document.
                removed = popup.evaluate("""async origin =>
                    (await chrome.runtime.sendMessage({op:'remove', origin}))?.ok === true
                """, ORIGIN)
                if not removed or not ready():
                    break
        return results
    finally:
        page.close()
