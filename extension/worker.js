'use strict';

// Browser-supplied sender identity is authoritative. No page-chosen site or tab.
const SCRIPT = 'qingxu-main';
const POPUP = chrome.runtime.getURL('popup.html');
const COOLDOWN = { login: 120000, renew: 60000 };
let chain = Promise.resolve();
function serial(work) {
  const result = chain.then(work);
  chain = result.catch(() => {});
  return result;
}
// Chrome 120–139 has setAccessLevel on session, but not on local. Missing
// support must not abort worker registration. Keep session at its trusted
// default and restrict local whenever the browser implements the method.
let protection;
async function protectLocal() {
  const local = chrome.storage.local;
  if (typeof local.setAccessLevel === 'function') {
    await local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
  }
  return true;
}
function storageReady() {
  // Share one attempt. A rejected or throwing method is a real error, not
  // the legacy API shape. Deny this request and let a later request retry.
  protection ??= protectLocal().catch(() => {
    protection = undefined;
    return false;
  });
  return protection;
}
const protectionFailed = () => ({ok:false, reason:'storage-protection'});
const denied = () => ({ok: false});
const getSites = async () => (await chrome.storage.local.get('sites')).sites ?? {};
// Accept only explicit integer seconds. Legacy sites and malformed settings
// retain the default grace period instead of coercing null or '' to zero.
const flags = s => ({
  login: s?.login === true,
  renew: s?.renew === true,
  delay: Number.isInteger(s?.delay) && s.delay >= 0 && s.delay <= 10 ? s.delay : 3
});
const key = origin => 'guard.' + origin;
const pattern = origin => 'https://' + new URL(origin).hostname + '/*';
const permitted = origin => chrome.permissions.contains({origins: [pattern(origin)]});
function site(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.hostname.includes('*')
      || ['chromewebstore.google.com', 'chrome.google.com'].includes(u.hostname)) return null;
    return u.origin;
  } catch { return null; }
}
async function guard(origin) {
  const k = key(origin);
  return (await chrome.storage.session.get(k))[k] || {};
}
async function pause(origin, value) {
  const s = await guard(origin);
  await chrome.storage.session.set({[key(origin)]: {...s, paused: value}});
}
async function eligible(sender, origin) {
  if (sender.tab?.incognito || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0
    || !sender.documentId || sender.origin !== origin || site(sender.tab.url) !== origin) return false;
  return permitted(origin);
}
async function foreground(tabId, origin) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || tab.incognito || tab.pendingUrl || site(tab.url) !== origin) return false;
  return (await chrome.windows.get(tab.windowId)).focused === true;
}
async function content(msg, sender) {
  const origin = site(sender.url);
  if (!origin || !(await eligible(sender, origin))) return denied();
  const policy = (await getSites())[origin];
  if (!policy) return denied();
  if (msg.op === 'logout') {
    await pause(origin, true);
    return {ok: true};
  }
  const g = await guard(origin);
  if (msg.op === 'status') return {ok: true, ...flags(policy), paused: !!g.paused};
  const k = msg.kind;
  if (msg.op !== 'claim' || sender.documentLifecycle !== 'active' || (k !== 'login' && k !== 'renew')
    || policy[k] !== true || g.paused || !(await foreground(sender.tab.id, origin))) return denied();
  const now = Date.now();
  if (g[k] && (now - g[k].at < COOLDOWN[k] ||
      (k === 'login' && g[k].doc === sender.documentId))) return denied();
  // Reserve the slot before replying, even if navigation or validation later fails.
  await chrome.storage.session.set({[key(origin)]: {...g, [k]: {at: now, doc: sender.documentId}}});
  return {ok: await permitted(origin)};
}
async function reconcile(sites) {
  const matches = [...new Set(Object.keys(sites).map(pattern))].sort();
  const [old] = await chrome.scripting.getRegisteredContentScripts({ids: [SCRIPT]});
  if (!matches.length) {
    if (old) await chrome.scripting.unregisterContentScripts({ids: [SCRIPT]});
    return;
  }
  if (old) {
    if (JSON.stringify(old.matches) !== JSON.stringify(matches))
      await chrome.scripting.updateContentScripts([{id: SCRIPT, matches}]);
  } else {
    await chrome.scripting.registerContentScripts([{
      id: SCRIPT, matches, js: ['content.js'], runAt: 'document_start',
      persistAcrossSessions: true, allFrames: false, world: 'ISOLATED'
    }]);
  }
}
// An inactive renderer may never reply. Persist the policy first, then notify
// existing tabs independently. Neither injection nor a tab's response owns
// the queue that protects writes, logout and the one-shot claim.
function refreshTabs(origin, enabled) {
  chrome.tabs.query({url: pattern(origin)}).then(tabs => {
    for (const t of tabs) {
      if (t.incognito || t.discarded || site(t.url) !== origin) continue;
      const action = enabled
        ? chrome.scripting.executeScript({target: {tabId: t.id}, files: ['content.js'],
            world: 'ISOLATED', injectImmediately: true})
        : chrome.tabs.sendMessage(t.id, {op:'refresh'}, {frameId: 0});
      // A page may close or lose site access before the notification arrives.
      action.catch(() => {});
    }
  }).catch(() => {});
}
async function repair() {
  if (!await storageReady()) return;
  const sites = await getSites();
  for (const o of Object.keys(sites)) {
    if (site(o) !== o || !(await permitted(o))) {
      delete sites[o];
      await chrome.storage.session.remove(key(o));
    }
  }
  await chrome.storage.local.set({sites});
  await reconcile(sites);
}
async function control(msg) {
  const sites = await getSites();
  if (msg.op === 'list') {
    const origins = Object.keys(sites).filter(o => site(o) === o);
    const guards = await chrome.storage.session.get(origins.map(key));
    const rows = origins.map(origin => ({
      origin, ...flags(sites[origin]), paused: !!guards[key(origin)]?.paused
    }));
    return {ok: true, rows};
  }
  const o = msg.origin;
  if (!o || site(o) !== o) return denied();
  if (msg.op === 'resume' && sites[o]) {
    if (!(await permitted(o))) return denied();
    await pause(o, false);
    refreshTabs(o, true);
    return {ok: true};
  }
  if (!['set','remove'].includes(msg.op)) return denied();
  const p = flags(msg);
  const enable = msg.op === 'set' && (p.login || p.renew);
  if (enable) {
    const t = await chrome.tabs.get(msg.tabId);
    if (!t.active || t.incognito || t.pendingUrl || site(t.url) !== o || !(await permitted(o))) return denied();
  }
  const next = {...sites};
  if (enable) next[o] = p;
  else delete next[o];
  try {
    await reconcile(next);
    await chrome.storage.local.set({sites: next});
  } catch (err) {
    await reconcile(sites).catch(() => {});
    if (!Object.keys(sites).some(x => pattern(x) === pattern(o)))
      await chrome.permissions.remove({origins:[pattern(o)]}).catch(() => {});
    throw err;
  }
  refreshTabs(o, enable);
  if (!enable) {
    await chrome.storage.session.remove(key(o));
    if (!Object.keys(next).some(x => pattern(x) === pattern(o))) {
      await chrome.permissions.remove({origins:[pattern(o)]});
    }
  }
  return {ok: true};
}
let repairing = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || sender.id !== chrome.runtime.id) { reply(denied()); return false; }
  // A snapshot must not wait for unrelated content-script requests. Respect
  // an earlier startup or permission repair before showing the saved sites.
  if (sender.url === POPUP && msg.op === 'list') {
    Promise.all([storageReady(), repairing])
      .then(([ready]) => ready ? control(msg) : protectionFailed())
      .then(reply, () => reply(denied()));
    return true;
  }
  serial(async () => {
    if (!await storageReady()) return sender.url === POPUP ? protectionFailed() : denied();
    if (sender.url === POPUP) return control(msg);
    return content(msg, sender);
  }).then(reply, () => reply(denied()));
  return true;
});
const sync = () => { repairing = serial(repair).catch(() => {}); };
chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
chrome.permissions.onRemoved.addListener(sync);
// Register all listeners synchronously before invoking optional APIs.
void storageReady();
