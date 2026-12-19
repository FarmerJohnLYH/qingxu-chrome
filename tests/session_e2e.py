"""Playwright integration tests against an installed extension and synthetic pages.

The caller provides a fresh Chromium context, a popup.html tab and an enable
helper. All fixture requests are intercepted. No input values are inspected.
"""

ORIGIN = "https://session.example.test"
OBSERVE_MS = 1900  # Includes the 180 ms scheduling delay and 900 ms DOM recheck.

LOGIN = """
<form method="post" action="/auth">
  <label>账户 <input id="account" name="account" required autocomplete="username"></label>
  <label>密码 <input id="secret" name="secret" type="password" required
    autocomplete="current-password"></label>
  <button type="submit" id="submit">登录</button>
</form>
<script>
document.querySelector('form').addEventListener('submit', e => {
  e.preventDefault();
  record();
});
</script>
"""

DIALOG = """
<button type="button" id="work">打开文档</button>
<button type="button" id="leave">退出登录</button>
<section role="dialog" id="notice" hidden>
  <p>会话即将过期</p>
  <button type="button" id="extend">延长会话</button>
</section>
<script>
document.getElementById('work').addEventListener('click', () => {
  document.getElementById('notice').hidden = false;
});
document.getElementById('notice').addEventListener('click', e => {
  if (e.target.closest('button')) record();
});
</script>
"""

BODY = """<!doctype html><html lang="zh"><meta charset="utf-8">
<title>合成测试站点</title>
<style>
body { margin: 24px; }
button, input { margin: 4px; padding: 8px; }
</style>
<body><output id="count">0</output>
<script>
function record() {
  const count = document.getElementById('count');
  count.textContent = String(Number(count.textContent) + 1);
}
</script>
"""

PAGES = {
    "login": LOGIN,
    "idle": DIALOG.replace('id="notice" hidden', 'id="notice"'),
    "ordinary": DIALOG.replace("延长会话", "确定"),
    "expired": DIALOG.replace("会话即将过期", "会话已经过期，请重新登录"),
    "ambiguous": DIALOG.replace("</section>", "<button>继续会话</button></section>"),
    "session": DIALOG,
}


def run(context, popup, enable):
    """Return named booleans. A setup failure cannot turn a no-op into a pass."""
    results = dict.fromkeys((
        "session_site_enabled",
        "manual_typing_no_auto_submit",
        "manual_submit_still_works",
        "renew_requires_recent_activity",
        "renew_rejects_generic_button",
        "renew_rejects_expired_session",
        "renew_rejects_ambiguous_buttons",
        "renew_cancels_in_background",
        "logout_pauses_site",
        "logout_pause_survives_navigation",
        "resume_reactivates_existing_tab",
        "renew_only_once_per_prompt",
        "renew_cooldown_across_navigation",
        "permission_revocation_cleans_site",
        "revoked_site_no_renewal",
        "session_no_unexpected_requests",
    ), False)
    unexpected = []
    page = context.new_page()
    page.set_default_timeout(5000)

    def reject(route):
        unexpected.append(True)
        route.abort()

    def fixture(route):
        request = route.request
        name = request.url.removeprefix(ORIGIN + "/")
        if request.method != "GET" or name not in PAGES or request.resource_type != "document":
            return reject(route)
        route.fulfill(
            status=200,
            content_type="text/html; charset=utf-8",
            headers={"Content-Security-Policy":
                     "default-src 'none'; script-src 'unsafe-inline'; "
                     "style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"},
            body=BODY + PAGES[name] + "</body></html>",
        )

    def visit(name):
        page.bring_to_front()
        page.goto(ORIGIN + "/" + name, wait_until="load")
        page.wait_for_function("() => document.hasFocus() && !document.hidden && isSecureContext")
        page.wait_for_timeout(350)  # Allow the isolated world to receive its site policy.

    def control(op):
        return popup.evaluate("msg => chrome.runtime.sendMessage(msg)", {"op": op, "origin": ORIGIN})

    def state(paused):
        return popup.evaluate("""async ({origin, paused}) => {
            const reply = await chrome.runtime.sendMessage({op: 'list'});
            return reply?.ok === true && reply.rows.some(s =>
              s.origin === origin && s.login && s.renew && s.paused === paused);
        }""", {"origin": ORIGIN, "paused": paused})

    def count():
        return int(page.locator("#count").text_content())

    def show_prompt():
        page.locator("#work").click()
        page.locator("#notice").wait_for(state="visible")

    def quiet():
        page.wait_for_timeout(OBSERVE_MS)
        return count() == 0

    def tab_state():
        # Chromium may emulate document focus in multiple Playwright pages.
        # Ask Chrome which tab is active in this popup's actual window.
        return popup.evaluate("""async origin => {
            const here = await chrome.tabs.getCurrent();
            const tabs = await chrome.tabs.query({windowId: here.windowId, url: origin + '/*'});
            if (tabs.length !== 1) return null;
            return {id: tabs[0].id, site: tabs[0].active, popup: here.active};
        }""", ORIGIN)

    phase = "setup"
    try:
        # Playwright checks routes in reverse registration order.
        page.route("**/*", reject)
        page.route(ORIGIN + "/**", fixture)
        visit("login")
        enabled = bool(enable(page, ORIGIN, login=True, renew=True)) and state(False)
        results["session_site_enabled"] = enabled
        if not enabled:
            return results

        phase = "manual"
        page.bring_to_front()
        page.locator("#account").press_sequentially("demo-user")
        page.locator("#secret").press_sequentially("dummy-input")
        results["manual_typing_no_auto_submit"] = quiet()
        page.locator("#submit").click()
        results["manual_submit_still_works"] = count() == 1

        for name, key in (
            ("idle", "renew_requires_recent_activity"),
            ("ordinary", "renew_rejects_generic_button"),
            ("expired", "renew_rejects_expired_session"),
            ("ambiguous", "renew_rejects_ambiguous_buttons"),
        ):
            phase = name
            visit(name)
            if name != "idle":
                show_prompt()
            page.locator("#notice").wait_for(state="visible")
            results[key] = quiet() and state(False)

        phase = "background"
        visit("session")
        before = tab_state()
        show_prompt()
        page.wait_for_timeout(300)
        popup.bring_to_front()
        start = tab_state()
        page.wait_for_timeout(OBSERVE_MS)
        clicks = count()
        end = tab_state()
        background = {"id": before["id"], "site": False, "popup": True} if before else None
        results["renew_cancels_in_background"] = bool(
            before and before["site"] and not before["popup"]
            and start == end == background and clicks == 0
        )
        print("Session background check", {
            "browser_background": bool(background and start == end == background),
            "document_focus": page.evaluate("() => document.hasFocus()"),
            "document_hidden": page.evaluate("() => document.hidden"),
            "renewal_clicks": clicks,
        })

        phase = "logout"
        visit("session")
        page.locator("#leave").click()
        for _ in range(20):
            if state(True):
                results["logout_pauses_site"] = True
                break
            page.wait_for_timeout(100)
        visit("session")
        show_prompt()
        results["logout_pause_survives_navigation"] = quiet() and state(True)

        phase = "resume"
        resumed = control("resume").get("ok") is True and state(False)
        page.wait_for_timeout(350)
        show_prompt()
        for _ in range(40):
            if count():
                break
            page.wait_for_timeout(100)
        renewed = resumed and count() == 1
        results["resume_reactivates_existing_tab"] = renewed
        show_prompt()
        page.wait_for_timeout(OBSERVE_MS)
        results["renew_only_once_per_prompt"] = renewed and count() == 1

        phase = "cooldown"
        visit("session")
        show_prompt()
        results["renew_cooldown_across_navigation"] = quiet() and renewed and state(False)

        phase = "revoke"
        removed = popup.evaluate("""async origin => {
            const grant = {origins: [origin + '/*']};
            return await chrome.permissions.contains(grant) &&
                   await chrome.permissions.remove(grant);
        }""", ORIGIN)
        for _ in range(30):
            cleaned = popup.evaluate("""async origin => {
                const match = origin + '/*';
                const reply = await chrome.runtime.sendMessage({op: 'list'});
                const scripts = await chrome.scripting.getRegisteredContentScripts();
                const key = 'guard.' + origin;
                return reply?.ok === true && !reply.rows.some(s => s.origin === origin)
                  && !scripts.some(s => s.matches.includes(match))
                  && !(await chrome.permissions.contains({origins: [match]}))
                  && !(key in await chrome.storage.session.get(key));
            }""", ORIGIN)
            if cleaned:
                break
            page.wait_for_timeout(100)
        results["permission_revocation_cleans_site"] = bool(removed and cleaned)
        visit("session")
        show_prompt()
        results["revoked_site_no_renewal"] = quiet() and bool(removed and cleaned)
        results["session_no_unexpected_requests"] = not unexpected
    except Exception as exc:
        # Never dump a page, message body, or input into the CI logs.
        print("Session integration failed", phase, type(exc).__name__)
    finally:
        try:
            control("remove")
        except Exception:
            print("Session fixture cleanup failed")
        page.close()
    return results
