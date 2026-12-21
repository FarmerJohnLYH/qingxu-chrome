"""Cross-platform checks for the shipped ZIP. No real websites or user profiles."""
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests"))
import popup_e2e


def chrome_for_testing(tmp, *, minimum=False):
    machine = platform.machine().lower()
    key = {"Windows": "win64", "Darwin": "mac-arm64" if machine in ("arm64", "aarch64")
           else "mac-x64", "Linux": "linux64"}[platform.system()]
    version = "120.0.6099.109"
    if not minimum:
        index = "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json"
        with urllib.request.urlopen(index, timeout=45) as response:
            version = json.load(response)["channels"]["Stable"]["version"]
    if len(version.split(".")) != 4 or not all(n.isdecimal() for n in version.split(".")):
        raise ValueError("Unexpected Chrome for Testing version")
    url = f"https://storage.googleapis.com/chrome-for-testing-public/{version}/{key}/chrome-{key}.zip"
    archive = tmp / "chrome.zip"
    print("Chrome for Testing", key, version)
    with urllib.request.urlopen(url, timeout=120) as response, archive.open("wb") as output:
        shutil.copyfileobj(response, output)
    chrome = tmp / ("chrome-" + key)
    if key == "win64":
        with zipfile.ZipFile(archive) as reader:
            reader.extractall(tmp)
        return chrome / "chrome.exe"
    subprocess.run(["unzip", "-q", str(archive), "-d", str(tmp)], check=True)
    if key.startswith("mac-"):
        return chrome / "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    return chrome / "chrome"


def prepare(tmp, output):
    version = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))["version"]
    package = ROOT / "dist" / f"Qingxu-{version}.zip"
    output.update(version=version, sha256=hashlib.sha256(package.read_bytes()).hexdigest())
    ext = tmp / "extension"
    with zipfile.ZipFile(package) as reader:
        assert reader.testzip() is None
        assert json.loads(reader.read("manifest.json"))["version"] == version
        for name in reader.namelist():
            assert "\\" not in name and not Path(name).is_absolute() and ".." not in Path(name).parts
            assert reader.read(name) == subprocess.check_output(
                ["git", "show", "HEAD:extension/" + name], cwd=ROOT)
        reader.extractall(ext)
    # Run the existing fixture generators against the unpacked ZIP, not a checkout
    # whose line endings or encoding might differ from the release.
    (tmp / "tests").mkdir()
    for script, target in (("build_dom.py", "dom"), ("preview.py", "preview")):
        shutil.copy2(ROOT / "tests" / script, tmp / "tests" / script)
        for asset in ("dom.html", "dom.js"):
            shutil.copy2(ROOT / "tests" / asset, tmp / "tests" / asset)
        subprocess.run([sys.executable, "-X", "utf8", str(tmp / "tests" / script), str(tmp / target)], check=True)
    return ext


def installed_checks(ctx, out):
    workers = ctx.service_workers
    worker = workers[0] if workers else ctx.wait_for_event("serviceworker", timeout=15000)
    assert worker.url.startswith("chrome-extension://") and worker.url.endswith("/worker.js")
    page = ctx.new_page()
    page.bring_to_front()
    page.goto(worker.url.removesuffix("worker.js") + "popup.html")
    page.locator("#state[data-mode]").wait_for()
    out["local_set_access_level"] = worker.evaluate("typeof chrome.storage.local.setAccessLevel")
    checks = {
        "worker_list": page.evaluate("""async () => {
            const r = await chrome.runtime.sendMessage({op:'list'});
            return r?.ok === true && Array.isArray(r.rows) && !r.rows.length;
        }"""),
        "popup_ready": page.locator("#state").get_attribute("data-mode") == "off",
        "retry_hidden": page.locator("#retry").is_hidden(),
        "version": page.evaluate("chrome.runtime.getManifest().version") == out["version"],
        "no_host_grants": page.evaluate("async()=>!(await chrome.permissions.getAll()).origins.length"),
        "no_registered_scripts": page.evaluate("async()=>!(await chrome.scripting.getRegisteredContentScripts()).length"),
        "unavailable_disabled": all(page.locator("#" + k).is_disabled() for k in ("login", "renew", "delay")),
        "no_config": not page.evaluate("async()=>Object.keys((await chrome.storage.local.get('sites')).sites || {}).length"),
    }
    page.locator("#sites").click()
    checks["empty_site_list"] = page.locator("#manage").is_visible() and not page.locator("#list .item").count()
    page.locator("#home").click()
    page.locator("#about").click()
    checks["privacy"] = page.locator("#privacy").is_visible() and out["version"] in page.locator("#version").inner_text()
    page.close()
    return checks


def launch(pw, profile, exe, ext):
    return pw.chromium.launch_persistent_context(
        str(profile), executable_path=str(exe), headless=False,
        ignore_default_args=["--disable-extensions"],
        args=["--headless=new", "--lang=en-US", "--no-first-run",
              f"--disable-extensions-except={ext}", f"--load-extension={ext}"])


def minimum_checks(pw, tmp, ext, out):
    """Run the unmodified release twice on Chrome 120, with no host access."""
    tmp.mkdir()
    exe = chrome_for_testing(tmp, minimum=True)
    checks = out["minimum"] = {}
    for phase in ("install", "restart"):
        ctx = launch(pw, tmp / "profile", exe, ext)
        try:
            ctx.set_default_timeout(8000)
            assert ctx.browser.version == "120.0.6099.109"
            if phase == "install":
                targets = [w for w in ctx.service_workers if w.url.endswith('/worker.js')]
                worker = targets[0] if targets else ctx.wait_for_event(
                    "serviceworker", predicate=lambda w: w.url.endswith('/worker.js'))
                popup_url = worker.url.removesuffix("worker.js") + "popup.html"
            page = ctx.new_page()
            page.bring_to_front()
            # Reuse the saved extension URL on restart so opening the UI can wake an idle worker.
            page.goto(popup_url)
            page.locator("#state[data-mode]").wait_for()
            # The DevTools target can precede extension bindings. Wait for a
            # successful worker reply rather than evaluating a half-loaded worker.
            probe = page.evaluate("""async () => {
                const reply = await chrome.runtime.sendMessage({op:'list'});
                return {api:typeof chrome.storage.local.setAccessLevel,
                        ready:reply?.ok === true && Array.isArray(reply.rows) && !reply.rows.length};
            }""")
            out["minimum_local_set_access_level"] = probe["api"]
            result = checks[phase] = {
                "api_absent": probe["api"] == "undefined",
                "worker_list": probe["ready"],
                "popup_ready": page.locator("#state").get_attribute("data-mode") == "off",
                "retry_hidden": page.locator("#retry").is_hidden(),
                "version": page.evaluate("chrome.runtime.getManifest().version") == out["version"],
            }
            # Chrome 120 does not allow openPopup() for unpacked extensions.
            # Exercise the real popup -> worker protocol with a foreground HTTPS tab.
            tab = ctx.new_page()
            tab.route("**/*", lambda route: route.fulfill(content_type="text/html", body="<h1>Fixture</h1>"))
            tab.goto("https://build.example.test/job/fixture/parameters/")
            tab.bring_to_front()
            result.update(page.evaluate("""async () => {
                const send = msg => chrome.runtime.sendMessage(msg);
                const [t] = await chrome.tabs.query({active:true,currentWindow:true});
                const denied = await send({op:'set', origin:'https://build.example.test',
                    tabId:t.id, login:true, renew:true, delay:0});
                const reply = await send({op:'list'});
                return {
                    foreground: t.id !== (await chrome.tabs.getCurrent()).id,
                    denied: denied?.ok === false,
                    empty_list: reply?.ok === true && Array.isArray(reply.rows) && !reply.rows.length,
                    no_grants: !(await chrome.permissions.getAll()).origins.length,
                    no_scripts: !(await chrome.scripting.getRegisteredContentScripts()).length,
                    no_config: !Object.keys((await chrome.storage.local.get('sites')).sites || {}).length
                };
            }"""))
            print("MINIMUM", ctx.browser.version, phase, result)
            assert all(result.values())
        finally:
            ctx.close()


def main(out):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace, sync_playwright() as pw:
        tmp = Path(workspace)
        ext = prepare(tmp, out)
        exe = chrome_for_testing(tmp)
        ctx = launch(pw, tmp / "profile", exe, ext)
        try:
            ctx.set_default_timeout(9000)
            out["chrome"] = ctx.browser.version
            out["installed"] = installed_checks(ctx, out)
            page = ctx.pages[0]
            page.goto((tmp / "dom/dom.html").as_uri())
            page.locator("#run").click()
            page.wait_for_function("document.querySelector('#summary').textContent.startsWith('完成')",
                                   timeout=60000, polling=100)
            out["dom"] = page.locator("#summary").inner_text()
            out["failures"] = page.locator("#results li.bad").all_text_contents()
            out["popup"] = popup_e2e.run(ctx, tmp / "preview")
            assert page.locator("#results li").count() >= 247 and not out["failures"]
            assert all(out["installed"].values()) and len(out["popup"]) >= 20 and all(out["popup"].values())
        finally:
            ctx.close()
        if platform.system() == "Windows":
            minimum_checks(pw, tmp / "minimum", ext, out)


if __name__ == "__main__":
    results = {"system": platform.system(), "machine": platform.machine()}
    try:
        main(results)
    finally:
        (ROOT / "out").mkdir(exist_ok=True)
        (ROOT / "out/desktop.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        print("DESKTOP", json.dumps(results, ensure_ascii=False))
