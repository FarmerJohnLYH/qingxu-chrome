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
  // Positive destination check as well as vetoes. Unknown POST routes stay manual.
  const loginRoute = /\/(?:log[-_]?in|log[-_]?on|sign[-_]?in|authenticate|auth|sessions?|j_(?:spring_)?security_check|登录|登錄|登入)(?:\.(?:php|asp|aspx|jsp|do|action|html?))?\/?$/i;
  const risky = /pay(?:ment)?|transfer|transaction|purchase|checkout|invoice|withdraw|refund|billing|charge|order|recipient|beneficiary|delet|remove|erase|closeaccount|accountclose|deactivate|destroy|terminate|revoke|reauth|reauthorize|confirm|verify|verification|consent|approve|authorize|grantaccess|bindaccount|createaccount|createanaccount|accountcreate|register|signup|changepass|resetpass|newpass|securitysettings|settingssecurity|支付|转账|轉帳|轉賬|交易|付款|收款|扣款|汇款|匯款|下单|訂單|订单|购买|購買|提现|提現|刪除|删除|注销|註銷|销户|銷戶|关闭账户|關閉帳戶|授权|授權|审批|審批|绑定|綁定|注册|註冊|修改密|重设密|重設密|重置密|验证身份|驗證身分|二次验证|再认证|重新验证/i;
  const suspicious = label => risky.test(label.normalize('NFKC').replace(/[\s\p{P}\p{Cf}]/gu,''));
  const reserved = /^(?:op|operation|cmd|command|action|intent|task|do|method|mode|scope|amount|price|currency|address|recipient|permissions?|target|event|flow)$/i;
  function permittedRoute(u, target) {
    try {
      const path = decodeURIComponent(u.pathname);
      if (unsafe(u.href) || outURL.test(u.href) || /%[a-f\d]{2}/i.test(path)
          || suspicious(path) || suspicious(decodeURIComponent(u.hash))) return false;
      const entry = /^\/(?:index|home|portal)?(?:\.(?:php|asp|aspx|jsp|html?))?\/?$/i;
      const loginHash = /^#\/?(?:log[-_]?in|sign[-_]?in|登录|登錄|登入)\/?$/i.test(decodeURIComponent(u.hash));
      if (!loginRoute.test(path) && (target || (!entry.test(path) &&
          !(loginHash && /^\/profile\.php$/i.test(path))))) return false;
      if (u.hash && !loginHash) return false;
      for (const [k,v] of u.searchParams) {
        if (reserved.test(k.replace(/[^a-z]/gi,'')) || suspicious(k) || suspicious(v) || /%[a-f\d]{2}/i.test(k+v)) return false;
      }
      return true;
    } catch { return false; }
  }
  // Restrict attention to metadata and headings. Never inspect field contents.
  const heading = 'h1,h2,h3,h4,h5,h6,legend,[role="heading"]';
  function riskyHeading(node) {
    if (!node) return false;
    if (node.matches('input,textarea,select,[contenteditable]') ||
        node.querySelector('input,textarea,select,[contenteditable]')) return true;
    return suspicious(node.innerText || '');
  }
  function unsafeMetadata(node) {
    if (!node) return false;
    if (['id','name','aria-label','title'].some(k => suspicious(attr(node,k)))) return true;
    return attr(node,'aria-labelledby').split(/\s+/).filter(Boolean)
      .some(id => riskyHeading(document.getElementById(id)));
  }
  function loginOnly(form,controls,button) {
    const dialog = form.closest(dialogSelector);
    if (unsafeMetadata(form) || unsafeMetadata(button) || unsafeMetadata(dialog)
        || suspicious(document.title) || many('h1').some(riskyHeading)
        || [...Element.prototype.querySelectorAll.call(dialog || form, heading)].some(riskyHeading)) return false;
    if (Element.prototype.querySelector.call(form, '[contenteditable],object,embed,iframe,[formaction],input[type=image]')) return false;
    const formControls = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype,'elements').get.call(form);
    if ([...formControls].some(x=>x.localName!=='fieldset' && !controls.includes(x))) return false;
    for (const el of controls) {
      const name = attr(el,'name').replace(/[-_.\[\]]/g,'').toLowerCase();
      if (reserved.test(name) || suspicious(name) || el.matches('[autocomplete*="cc-" i],[dirname]')) return false;
      if (el.type==='hidden' && name && !/^(?:csrf(?:middleware)?token|csrf|xsrf(?:token)?|token|requestverificationtoken|authenticitytoken|nonce|return(?:to|url)?|redirect(?:uri|url|to)?|next|rememberme|utf8|execution|viewstate|eventvalidation|viewstategenerator)$/.test(name)) return false;
      if (el.type==='checkbox' && !/^(?:remember(?:me|user|username|login)?|keepmesignedin|stayloggedin|staysignedin|persistent|persistlogin)$/.test(name)) return false;
      if (el.type==='submit' && name && !/^(?:login|signin|logon|submit|submitlogin|submitbutton|btnlogin|loginbutton|commit)$/.test(name)) return false;
    }
    return true;
  }
  const renewText = /^(?:延长会话|延长登录时间|延续会话|继续会话|会话续期|保持登录|保持登入|延長工作階段|繼續登入|extendsession|renewsession|stayloggedin|staysignedin|continuesession|keepmesignedin)$/;
  const warningText = /(?:会话|登录|登入|工作階段|session|signed?in).{0,38}(?:失效|到期|过期|超时|结束|終止|即將|逾時|expir(?:e|ing)|timeout|endsoon)|(?:即将|即將).{0,10}(?:退出登录|登出)|(?:signedout|loggedout)(?:in|soon)/i;
  const dialogSelector = 'dialog[open],[role="alertdialog"],[role="dialog"],[aria-modal="true"]';
  const challenge = [
    'input[autocomplete~="one-time-code" i]', 'input[autocomplete~="new-password" i]',
    'input[name*="otp" i]', 'input[name*="captcha" i]', 'input[name*="verification" i]',
    '[id*="captcha" i]', '[class*="captcha" i]', '[data-sitekey]',
    'iframe[src*="captcha" i]', 'iframe[src*="challenges.cloudflare" i]',
    '[aria-invalid="true"]', '.login-error:not(:empty)', '#error_message:not(:empty)'
  ].join(',');
  const filled = new WeakSet();
  let renewed = new WeakSet();
  let policy, stopped = false, attempted = false, manual = false;
  let timer, running = false, pending = false, lastUse = -Infinity, epoch = 0;
  let heartbeat, until = 0;
  const probed = new WeakSet();
  const observer = new MutationObserver(records => {
    // Ignore the synchronous required/restore pair from the native check.
    if (records.some(r => r.attributeName !== 'required' || !probed.has(r.target))) schedule();
  });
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
    return el.matches(':autofill:valid') && !el.readOnly && visible(el);
  }
  function committed(el) {
    return el.required || filled.has(el);
  }
  function nativeNonempty(el) {
    if (el.required) return el.matches(':autofill:valid');
    // A password preview can look filled while an optional input is empty.
    // Ask the browser for a boolean, never the input contents. Restore the
    // original constraints synchronously, before site handlers or submission.
    probed.add(el);
    try {
      el.required = true;
      return el.matches(':autofill:valid');
    } finally { el.required = false; }
  }
  function prefilledGerrit(form, url, controls, user, pass, button) {
    // Only the classic LDAP form can recover a fill that predates injection.
    // Never generalize to optional fields on arbitrary password forms.
    return /\/login\/?$/.test(location.pathname) && url.href === location.href &&
      !!document.querySelector('body#login_ldap #gerrit_body h1 #hostName') &&
      Element.prototype.matches.call(form, '#gerrit_body form#login_form') &&
      controls.length === 4 && controls.some(el => el.matches('input#f_remember[type="checkbox"][name="rememberme"]')) &&
      user.matches('input#f_user[type="text"][name="username"]') &&
      pass.matches('input#f_pass[name="password"]') &&
      button.matches('input#b_signin[type="submit"][value="Sign In" i]') &&
      nativeNonempty(user) && nativeNonempty(pass);
  }
  function loginCandidate() {
    if (!policy?.login || attempted || manual || document.readyState === 'loading' ||
        !permittedRoute(new URL(location.href), false)) return;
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
        || !permittedRoute(url, true)) return;
    const controls = many('input,button,textarea,select').filter(el => el.form === form);

    // Read-only, nameless text samples are excluded from native form data.
    // Named, editable, required, autofilled or password controls are never ignored.
    const users = controls.filter(el => el.localName === 'input' && ['text','email','tel'].includes(el.type)
      && !(el.type==='text' && el.readOnly && !el.required && !attr(el,'name')
        && !attr(el,'autocomplete') && !el.matches(':autofill')));
    const submitters = controls.filter(el => el.type === 'submit');
    if (controls.some(el => el.hasAttribute('form')) || users.length !== 1 || !auto(users[0]) || submitters.length !== 1 ||
        controls.some(el => !['text','email','tel','password','hidden','checkbox','submit','button'].includes(el.type))
        || !Element.prototype.matches.call(form, ':valid')) return;
    const button = submitters[0];
    if (!loginOnly(form, controls, button) || !visible(button) || button.matches('[formaction],[formmethod],[formtarget],[formnovalidate],[formenctype],[popovertarget],[commandfor]')) return;
    // Only inspect the submit control's fixed label. No input data is extracted.
    const known = button.localName === 'button'
      ? loginText.test(normal(button.innerText))
      : button.matches('input[type="submit" i]:is([value="登录"],[value="登入"],[value="登陆"],[value="Log in" i],[value="Sign in" i],[value="Login" i])');
    if (!known || (!(committed(users[0]) && committed(pass)) &&
        !prefilledGerrit(form, url, controls, users[0], pass, button))) return;
    return {kind:'login', button, form, pass, user:users[0], action:url.href, page:location.href};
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
    return b && ['kind','button','pass','form','user','action','page','dialog'].every(k => a[k] === b[k]);
  }
  let cancelWait;
  function delayLogin(seconds) {
    if (!seconds) return true;
    return new Promise(resolve => {
      const host = document.createElement('div');
      const shadow = host.attachShadow({mode:'closed'});
      host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;display:block';
      const bar = document.createElement('div'), label = document.createElement('span');
      const cancel = document.createElement('button');
      bar.style.cssText = 'display:flex;gap:16px;align-items:center;padding:10px 12px 10px 18px;background:#192231;color:white;box-shadow:0 5px 22px #0003;border-radius:16px;font:14px/1.4 system-ui,sans-serif';
      cancel.type='button';
      cancel.innerText='取消';
      cancel.style.cssText='font:inherit;background:white;color:#0756bf;padding:7px 12px;border:0;border-radius:10px;cursor:pointer';
      label.setAttribute('role','status');
      bar.append(label,cancel);
      shadow.append(bar);
      let tick, done=false;
      function finish(ok) {
        if (done) return;
        done=true;
        clearTimeout(tick);
        host.remove();
        cancelWait=undefined;
        resolve(ok);
      }
      cancelWait = () => finish(false);
      const abort = () => { manual=true; epoch++; finish(false); };
      cancel.addEventListener('pointerdown',abort);
      cancel.addEventListener('click',abort);
      document.documentElement.append(host);
      const end = performance.now()+seconds*1000;
      function show() {
        if (!active() || stopped || manual || !host.isConnected || !visible(host)) { manual=true; finish(false); return; }
        const remaining=end-performance.now();
        if (remaining<=0) { finish(true); return; }
        label.innerText='轻续 · '+Math.ceil(remaining/1000)+' 秒后登录';
        tick=setTimeout(show, Math.min(remaining,1000));
      }
      label.innerText='轻续 · 准备登录';
      show();
    });
  }
  async function check() {
    timer = undefined;
    if (running) { pending = true; return; }
    running = true;
    const revision = epoch;
    try {
      const a = candidate();
      if (!a) return;
      if (a.kind === 'login') {
        const seconds = policy.delay === undefined ? 1 :
          Number.isInteger(policy.delay) && policy.delay >= 0 && policy.delay <= 10 ? policy.delay : 3;
        if (seconds && !await delayLogin(seconds)) return;
      } else {
        await new Promise(resolve => setTimeout(resolve,900));
      }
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
    timer = setTimeout(check, policy.login ? 0 : 180);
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
    cancelWait?.();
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
      if (b?.form && Element.prototype.querySelector.call(b.form,'input[type="password" i]')) {
        manual = true; epoch++; cancelWait?.();
      }
    }
    if (e.type === 'keydown' && t?.closest(dialogSelector)) {
      epoch++; renewed.add(t.closest(dialogSelector));
    }
    schedule();
  }
  function fieldChange(e) {
    const el = e.target;
    if (policy?.login === false || stopped || !e.isTrusted || !(el instanceof HTMLInputElement) ||
        !['password','text','email','tel','checkbox'].includes(el.type) || !el.form ||
        !Element.prototype.querySelector.call(el.form,'input[type="password" i]')) return;
    if (el.type!=='checkbox' && el.matches(':autofill')) filled.add(el);
    else { manual = true; if (policy) epoch++; cancelWait?.(); }
    schedule();
  }
  function onSubmit(e) {
    if (stopped || !(e.target instanceof HTMLFormElement)) return;
    if (outURL.test(attr(e.target,'action'))) signOut();
    if (Element.prototype.querySelector.call(e.target,'input[type="password" i]')) {
      manual = true; if (policy) epoch++; cancelWait?.();
    }
  }
  function wake() {
    if (!policy || stopped) return;
    if (outURL.test(location.href)) { signOut(); return; }
    schedule(); burst();
  }
  async function refresh() {
    const rev = ++epoch;
    cancelWait?.();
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
    cancelWait?.();
    observer.disconnect();
    clearTimeout(timer); clearInterval(heartbeat);
    listeners.abort();
    chrome.runtime.onMessage.removeListener(receive);
    delete globalThis[slot];
  }
  function receive(msg,sender) {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.op === 'stop') stop();
    // A delayed notification may arrive after re-enabling. Always consult
    // the current policy instead of acting on a stale removal.
    if (msg.op === 'refresh') void refresh();
  }
  globalThis[slot] = {refresh};
  chrome.runtime.onMessage.addListener(receive);
  const listen = (name, fn) => window.addEventListener(name,fn,{capture:true,passive:true,signal:listeners.signal});
  for (const name of ['pointerdown','click','keydown','wheel']) listen(name, interaction);
  for (const name of ['change','input']) listen(name, fieldChange);
  for (const name of ['focus','pageshow','DOMContentLoaded','visibilitychange','hashchange','popstate']) listen(name, wake);
  listen('submit',onSubmit);
  listen('scroll',() => { if (policy?.login && !manual && !attempted) schedule(); });
  function deactivate(e) {
    if (e.type==='blur' && e.target!==window) return;
    if (e.type==='visibilitychange' && !document.hidden) return;
    lastUse = -Infinity;
    if (policy) epoch++;
    cancelWait?.();
  }
  for (const name of ['pagehide','blur','visibilitychange']) listen(name,deactivate);
  void refresh();
})();
