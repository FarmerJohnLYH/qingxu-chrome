// Runs in the extension's isolated world, only in a top-level HTTPS document.
(() => {
  'use strict';
  if (window.top !== window || location.protocol !== 'https:' || !isSecureContext) return;
  const slot = Symbol.for('qingxu.instance');
  if (globalThis[slot]) { globalThis[slot].refresh(); return; }

  const many = selector => Array.from(document.querySelectorAll(selector));
  const attr = (el, name) => Element.prototype.getAttribute.call(el, name) ?? '';
  const active = () => document.visibilityState === 'visible' && document.hasFocus()
    && !document.prerendering && !document.hidden;
  const normal = text => text.trim().replace(/\s+/g, '').toLowerCase();
  const loginText = /^(?:登录|登入|登陆|立即登录|安全登录|登錄|login|signin|logon)$/;
  const outText = /^(?:退出|退出登录|安全退出|登出|注销|登出账号|注销登录|登出帳號|登出系統|logout|signout|logoff)$/;
  const outURL = /(?:^|[/?#&=._-])(?:log[-_]?out|sign[-_]?out|log[-_]?off|logged[-_]?out)(?:$|[/?#&=._-])/i;
  const unsafeFlow = /(?:^|[/?#&=._-])(?:signup|sign-up|register|enroll|forgot|reset|recover|(?:change|reset|new|forgot|update|set|recover)[-_]?(?:password|passwd|pwd)|(?:password|passwd|pwd)[-_/]?(?:edit|change|reset|recovery|update)|(?:修改|更改|变更|變更|重置|重设|重設|找回|更新|設定|设置)(?:密码|密碼)|verify|verification|challenge|otp|mfa|2fa|error|failed|denied)(?:$|[/?#&=._-])/i;
  function unsafe(href) {
    try { return unsafeFlow.test(href) || unsafeFlow.test(decodeURIComponent(href)); }
    catch { return true; }
  }
  const renewText = /^(?:延长会话|延长登录时间|延续会话|继续会话|会话续期|保持登录|保持登入|延長工作階段|繼續登入|extendsession|renewsession|stayloggedin|staysignedin|continuesession|keepmesignedin)$/;
  const warningText = /(?:会话|登录|登入|工作階段|session|signed?in).{0,38}(?:失效|到期|过期|超时|结束|終止|即將|逾時|expir(?:e|ing)|timeout|endsoon)|(?:即将|即將).{0,10}(?:退出登录|登出)|(?:signedout|loggedout)(?:in|soon)/i;
  const dialogSelector = 'dialog[open],[role="alertdialog"],[role="dialog"],[aria-modal="true"]';
  const challenge = [
    'input[autocomplete~="one-time-code" i]', 'input[autocomplete~="new-password" i]',
    'input[name*="otp" i]', 'input[name*="captcha" i]', 'input[name*="verification" i]',
    '[id*="captcha" i]', '[class*="captcha" i]', '[data-sitekey]',
    'iframe[src*="captcha" i]', 'iframe[src*="challenges.cloudflare" i]',
    '[aria-invalid="true"]', '.login-error:not(:empty)'
  ].join(',');
  const filled = new WeakSet();
  let renewed = new WeakSet();
  let policy, stopped = false, attempted = false, manual = false;
  let timer, running = false, pending = false, lastUse = -Infinity, epoch = 0;
  let heartbeat, until = 0;
  const observer = new MutationObserver(() => schedule());
  const listeners = new AbortController();
  function visible(el) {
    if (!el || !el.isConnected || el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]')
        || el.matches(':disabled')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.top < 0 || r.left < 0 ||
        r.bottom > innerHeight || r.right > innerWidth) return false;
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.visibility !== 'visible' || s.display === 'none' || Number(s.opacity) < .5) return false;
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  }
  function auto(el) {
    return el.matches(':autofill:valid') && !el.readOnly && visible(el) &&
      (el.required || filled.has(el));
  }
  function loginCandidate() {
    if (!policy?.login || attempted || manual || document.readyState === 'loading' ||
        unsafe(location.href)) return;
    const passwords = many('input[type="password" i]');
    if (passwords.length !== 1 || !auto(passwords[0]) || document.querySelector(challenge)
      || document.querySelector('base[target],[role="alert"]:not(:empty)')) return;
    const pass = passwords[0], form = pass.form;
    if (!form || attr(form, 'method').toLowerCase() !== 'post' ||
        !['','_self'].includes(attr(form,'target').toLowerCase()) ||
        Element.prototype.hasAttribute.call(form,'novalidate') ||
        !['','application/x-www-form-urlencoded','multipart/form-data'].includes(attr(form,'enctype').toLowerCase())) return;
    let url;
    try { url = new URL(attr(form,'action') || location.href, document.baseURI); } catch { return; }
    if (url.origin !== location.origin || url.protocol !== 'https:' || url.username || url.password
        || unsafe(url.href) || outURL.test(url.href)) return;
    const controls = many('input,button,textarea,select').filter(el => el.form === form);
    const users = controls.filter(el => el.localName === 'input' && ['text','email','tel'].includes(el.type));
    const submitters = controls.filter(el => el.type === 'submit');
    if (controls.some(el => el.hasAttribute('form')) || users.length !== 1 || !auto(users[0]) || submitters.length !== 1 ||
        controls.some(el => !['text','email','tel','password','hidden','checkbox','submit','button'].includes(el.type))
        || !Element.prototype.matches.call(form, ':valid')) return;
    const button = submitters[0];
    if (!visible(button) || button.matches('[formaction],[formmethod],[formtarget],[formnovalidate],[formenctype],[popovertarget],[commandfor]')) return;
    // Only inspect the submit control's fixed label. No input data is extracted.
    const known = button.localName === 'button'
      ? loginText.test(normal(button.innerText))
      : button.matches('input[type="submit" i]:is([value="登录"],[value="登入"],[value="登陆"],[value="Log in" i],[value="Sign in" i],[value="Login" i])');
    if (known) return {kind:'login', button, form, pass, user:users[0], action:url.href};
  }
  function renewalCandidate() {
    if (!policy?.renew) return;
    const dialogs = many(dialogSelector).filter(d => d.getClientRects().length && !d.closest('[hidden],[aria-hidden="true"]'));
    if (dialogs.length !== 1) { if (!dialogs.length) renewed = new WeakSet(); return; }
    if (performance.now() - lastUse > 300000 || document.querySelector('input[type="password" i]') ||
        document.querySelector(challenge)) return;
    const d = dialogs[0];
    if (renewed.has(d) || d.closest('form') ||
        d.querySelector('input,textarea,select,iframe,form,[contenteditable],a[href],object,embed')) return;
    // Inspect only the text of a visible, input-free timeout prompt.
    const notice = normal(d.innerText.slice(0, 500));
    const pendingExpiry = /即将|即將|将于|將於|将在|將在|快要|[0-9]+(?:秒|分|:)|will|aboutto|soon|expiring|in[0-9]+|[0-9]+(?:seconds?|minutes?|s|m)/;
    if (!pendingExpiry.test(notice) || !warningText.test(notice) || /已(?:经|經)?(?:失效|到期|过期|過期|超时|逾時|结束|終止)|重新(?:登录|登入|登錄)|expired|timedout|sign(?:back)?inagain|loginagain|session(?:has)?ended/.test(notice)) return;
    const choices = Array.from(d.querySelectorAll('button')).filter(b => !b.form &&
      !b.matches('[form],[formaction],[popovertarget],[commandfor]') &&
      visible(b) && renewText.test(normal(b.innerText)));
    if (choices.length === 1 && !renewed.has(choices[0])) return {kind:'renew', button:choices[0], dialog:d};
  }
  function candidate() {
    if (!policy || policy.paused || stopped || !active() || outURL.test(location.href)) return;
    return loginCandidate() || renewalCandidate();
  }
  async function send(payload) {
    try { return await chrome.runtime.sendMessage(payload); } catch { return null; }
  }
  function same(a,b) {
    return b && ['kind','button','pass','form','user','action','dialog'].every(k => a[k] === b[k]);
  }
  async function check() {
    timer = undefined;
    if (running) { pending = true; return; }
    running = true;
    const revision = epoch;
    try {
      const a = candidate();
      if (!a) return;
      await new Promise(resolve => setTimeout(resolve, a.kind === 'login' ? 550 : 900));
      if (revision !== epoch || !same(a, candidate())) return;
      const result = await send({op:'claim', kind:a.kind});
      if (!result?.ok) {
        if (a.kind === 'login') attempted = true;
        else { renewed.add(a.dialog); renewed.add(a.button); }
        return;
      }
      if (revision !== epoch || !same(a, candidate())) return;
      if (a.kind === 'login') {
        attempted = true;
        HTMLFormElement.prototype.requestSubmit.call(a.form, a.button);
      } else {
        lastUse = -Infinity;
        renewed.add(a.dialog);
        renewed.add(a.button);
        HTMLElement.prototype.click.call(a.button);
      }
    } catch { /* A detached document or unexpected DOM must never force a submit. */ }
    finally {
      running = false;
      if (pending) { pending = false; schedule(); }
    }
  }
  function schedule() {
    if (timer !== undefined || stopped || !active() || !policy || policy.paused ||
        (!policy.renew && (!policy.login || attempted || manual))) return;
    timer = setTimeout(check, 180);
  }
  // Brief local checks cover delayed autofill with no DOM mutation.
  function burst() {
    until = performance.now() + 10000;
    if (heartbeat || !policy?.login || attempted || manual || !active()) return;
    heartbeat = setInterval(() => {
      if (stopped || !policy?.login || attempted || manual || !active() || performance.now() > until) {
        clearInterval(heartbeat);
        heartbeat = undefined;
      } else schedule();
    }, 800);
  }
  function signOut() {
    if (stopped) return;
    stopped = true;
    epoch++;
    observer.disconnect();
    void send({op:'logout'});
  }
  function interaction(e) {
    if (!policy || stopped || !e.isTrusted || !active()) return;
    lastUse = performance.now();
    const t = e.target instanceof Element ? e.target : null;
    if (t && (e.type === 'click' || e.type === 'pointerdown')) {
      const b = t.closest('button,a,[role="button"],[role="menuitem"],input[type="submit" i]');
      if (b && (outURL.test(attr(b,'href')) || outText.test(normal(attr(b,'aria-label'))) ||
          (b.localName !== 'input' && outText.test(normal(b.innerText || ''))) ||
          b.matches('input[type="submit" i]:is([value="退出"],[value="退出登录"],[value="注销"],[value="Logout" i])'))) {
        signOut(); return;
      }
      if (t.closest(dialogSelector)) { epoch++; renewed.add(t.closest(dialogSelector)); }
      if (b?.type === 'submit' && b.form && Element.prototype.querySelector.call(b.form,'input[type="password" i]')) manual = true;
    }
    if (e.type === 'keydown' && t?.closest(dialogSelector)) {
      epoch++; renewed.add(t.closest(dialogSelector));
    }
    schedule();
  }
  function fieldChange(e) {
    const el = e.target;
    if (!policy?.login || stopped || !e.isTrusted || !(el instanceof HTMLInputElement) ||
        !['password','text','email','tel'].includes(el.type) || !el.form ||
        !Element.prototype.querySelector.call(el.form,'input[type="password" i]')) return;
    if (el.matches(':autofill')) filled.add(el);
    else { manual = true; epoch++; }
    schedule();
  }
  function onSubmit(e) {
    if (!policy || stopped || !(e.target instanceof HTMLFormElement)) return;
    if (outURL.test(attr(e.target,'action'))) signOut();
    if (Element.prototype.querySelector.call(e.target,'input[type="password" i]')) {
      manual = true; epoch++;
    }
  }
  function wake() {
    if (!policy || stopped) return;
    if (outURL.test(location.href)) { signOut(); return; }
    schedule(); burst();
  }
  async function refresh() {
    const rev = ++epoch;
    observer.disconnect();
    policy = null;
    const current = await send({op:'status'});
    if (epoch !== rev) return;
    if (!current?.ok || current.paused || (!current.login && !current.renew)) { stop(); return; }
    stopped = false;
    policy = current;
    observer.observe(document, {subtree:true,childList:true,attributes:true,
      attributeFilter:['open','aria-hidden','disabled','hidden','aria-disabled','role','type','required']});
    wake();
  }
  function stop() {
    stopped = true; policy = null; epoch++;
    observer.disconnect();
    clearTimeout(timer); clearInterval(heartbeat);
    listeners.abort();
    chrome.runtime.onMessage.removeListener(receive);
    delete globalThis[slot];
  }
  function receive(msg,sender) {
    if (sender.id === chrome.runtime.id && msg.op === 'stop') stop();
  }
  globalThis[slot] = {refresh};
  chrome.runtime.onMessage.addListener(receive);
  const listen = (name, fn) => window.addEventListener(name,fn,{capture:true,passive:true,signal:listeners.signal});
  for (const name of ['pointerdown','click','keydown','wheel']) listen(name, interaction);
  for (const name of ['change','input']) listen(name, fieldChange);
  for (const name of ['focus','pageshow','DOMContentLoaded','visibilitychange','hashchange','popstate']) listen(name, wake);
  listen('submit',onSubmit);
  listen('pagehide',() => { epoch++; });
  void refresh();
})();
