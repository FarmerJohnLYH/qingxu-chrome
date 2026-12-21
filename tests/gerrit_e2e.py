"""Offline Gerrit LDAP regression with Chrome's real, synthetic saved login.

The caller seeds ORIGIN in a disposable password manager. All requests stay
inside Playwright. Neither the fixture nor the runner reads any field or body.
"""

from defaults_e2e import DEFAULT_DELAY

ORIGIN = "https://gerrit.example.test"
LOGIN = ORIGIN + "/login/"
READY = ORIGIN + "/ready"

# Gerrit renders the same 401 and self-POST form with and without an error.
# These fields intentionally lack required, even when the extension loads late.
FORM = """<!doctype html><html lang="en">
<meta charset="utf-8"><title>Gerrit Code Review - Sign In</title>
<body class="login" id="login_ldap"><div id="gerrit_body">
<h1>Sign In to Gerrit Code Review at <span id="hostName">gerrit.example.test</span></h1>
<!--error-->
<form method="POST" action="/login/" id="login_form" autocomplete="off">
  <table>
    <tr><th>Username</th><td><input name="username" id="f_user" type="text" tabindex="1"></td></tr>
    <tr><th>Password</th><td><input name="password" id="f_pass" type="password" tabindex="2"></td></tr>
    <tr><td></td><td><input name="rememberme" id="f_remember" type="checkbox" value="1"
      checked tabindex="3"><label for="f_remember">Remember me</label></td></tr>
    <tr><td></td><td><input id="b_signin" type="submit" value="Sign In" tabindex="4">
      <a href="../" id="cancel_link">Cancel</a></td></tr>
  </table>
</form></div>
<script>
const user = document.querySelector('#f_user'), pass = document.querySelector('#f_pass');
sessionStorage.removeItem('validSubmit');
user.focus();
// Assert a committed pair even on the negative control. An empty preview
// alone must not pass the test that checks rejection of a login error.
function committedPair() {
  try {
    user.required = pass.required = true;
    return user.matches(':autofill:valid') && pass.matches(':autofill:valid');
  } finally {
    user.required = pass.required = false;
  }
}
document.querySelector('#login_form').onsubmit = event => {
  const valid = committedPair() && document.hasFocus() && !document.hidden;
  document.querySelector('#b_signin').disabled = true;
  if (!valid || event.submitter !== document.querySelector('#b_signin')) {
    document.body.dataset.rejected = 'true';
    return false;
  }
  sessionStorage.setItem('validSubmit', 'yes');
  return true;
};
</script></body></html>"""


def run(ctx, popup, enable, enable_from_toolbar):
    checks = dict.fromkeys((
        "prefilled_before_grant", "enabled", "switched_to_popup",
        "same_path_post", "no_repeat", "error_blocks_retry",
        "no_unexpected_requests", "removed",
    ), False)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    posts = 0
    unexpected = False
    phase = "prefill"

    def fixture(route):
        nonlocal posts, unexpected
        req = route.request
        if req.resource_type == "document" and req.frame == page.main_frame:
            if req.method == "GET" and req.url == READY:
                body, status = "<title>Ready</title>", 200
            elif req.method == "GET" and req.url == LOGIN:
                error = '<div id="error_message">Invalid username or password.</div>'
                body, status = FORM.replace("<!--error-->", error if phase == "error" else ""), 401
            elif req.method == "POST" and req.url == LOGIN:
                posts += 1
                body, status = '<h1 id="success">Signed in</h1>', 200
            else:
                unexpected = True
                return route.abort()
        else:
            unexpected = True
            return route.abort()
        route.fulfill(status=status, content_type="text/html; charset=utf-8", body=body,
                      headers={"Cache-Control": "no-store", "Content-Security-Policy":
                               "default-src 'none'; script-src 'unsafe-inline'; "
                               "form-action 'self'; base-uri 'none'"})

    def visit():
        page.bring_to_front()
        response = page.goto(LOGIN, wait_until="load")
        page.wait_for_timeout(400)
        page.keyboard.press("Tab")  # Let Chrome commit a preview without pressing Sign In.
        page.wait_for_function("""() => document.hasFocus() && !document.hidden &&
          !!document.querySelector('#f_user:autofill') && !!document.querySelector('#f_pass:autofill')""")
        return response.status == 401 and page.evaluate('committedPair()')

    def quiet():
        return page.evaluate("""() => !!document.querySelector('#b_signin:enabled') &&
                                       !document.body.hasAttribute('data-rejected')""")

    def remove():
        return popup.evaluate("""async origin =>
          (await chrome.runtime.sendMessage({op:'remove', origin}))?.ok === true""", ORIGIN)

    page.route("**/*", fixture)
    try:
        checks["prefilled_before_grant"] = visit() and quiet() and posts == 0
        # Check the switch before granting access. With no countdown the
        # prefilled page may already have submitted when the toolbar closes.
        popup.bring_to_front()
        page.wait_for_timeout(200)
        switched = popup.evaluate("async () => (await chrome.tabs.getCurrent()).active")
        checks["switched_to_popup"] = switched and posts == 0 and quiet()
        page.bring_to_front()
        phase = "enable"
        checks["enabled"] = bool(enable_from_toolbar(page, ORIGIN))
        if not checks["enabled"]:
            return checks
        page.locator("#success").wait_for(timeout=DEFAULT_DELAY * 1000 + 2300)
        checks["same_path_post"] = (posts == 1 and page.url == LOGIN
                                    and page.evaluate("sessionStorage.getItem('validSubmit') === 'yes'"))

        phase = "cooldown"
        loaded = visit()
        page.wait_for_timeout(max(3, DEFAULT_DELAY) * 1000 + 1200)
        checks["no_repeat"] = loaded and posts == 1 and quiet()

        # Reset the site via its normal controls so cooldown cannot mask a
        # missing error-page veto. Only the blank page is open during setup.
        phase = "error"
        page.goto(READY)
        if not remove() or not enable(page, ORIGIN, login=True, renew=False, delay=0):
            return checks
        loaded = visit()
        page.wait_for_timeout(1900)
        checks["error_blocks_retry"] = (loaded and page.locator("#error_message").is_visible()
                                        and posts == 1 and quiet())
        checks["no_unexpected_requests"] = not unexpected
    except Exception as exc:
        print("Gerrit regression", phase, type(exc).__name__, {
            "post_seen": posts > 0, "unexpected": unexpected,
        })
    finally:
        page.close()
        try:
            checks["removed"] = remove()
        except Exception:
            print("Gerrit fixture cleanup failed")
    return checks
