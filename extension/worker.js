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
const ALL = 'https://*/*';
const hasAll = () => chrome.permissions.contains({origins:[ALL]});
const enabled = policy => policy?.login === true || policy?.renew === true;
const DEFAULT_DELAY = 1;
const defaultRule = policy => enabled(policy) ? flags({...policy, delay:DEFAULT_DELAY}) : null;
async function settings() {
  const {sites = {}, overrides = {}, defaults} =
    await chrome.storage.local.get(['sites','overrides','defaults']);
  // A host grant by itself never turns automation on. Conversely a saved
  // default without the wildcard grant cannot borrow a narrower permission.
  const active = enabled(defaults) && await hasAll() ? defaultRule(defaults) : null;
  return {sites, overrides, defaults:active, revoked:enabled(defaults) && !active};
}
function rule(cfg, origin) {
  if (cfg.defaults && Object.hasOwn(cfg.overrides, origin)) return cfg.overrides[origin];
  return cfg.sites[origin] ?? cfg.defaults;
}
// Accept only explicit integer seconds. Missing values use the current default.
// Keep the conservative 3 s fallback for corrupt values instead of coercing to 0.
const flags = s => ({
  login: s?.login === true,
  renew: s?.renew === true,
  delay: s?.delay === undefined ? DEFAULT_DELAY :
    Number.isInteger(s.delay) && s.delay >= 0 && s.delay <= 10 ? s.delay : 3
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
  const cfg = await settings();
  const policy = rule(cfg, origin);
  if (!enabled(policy)) return denied();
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
  const inherited = cfg.defaults && !Object.hasOwn(cfg.sites, origin);
  return {ok: await permitted(origin) && (!inherited || await hasAll())};
}
async function reconcile(sites, defaults) {
  const matches = defaults ? [ALL] : [...new Set(Object.keys(sites).map(pattern))].sort();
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
  chrome.tabs.query({url: origin ? pattern(origin) : ALL}).then(tabs => {
    for (const t of tabs) {
      const here = site(t.url);
      if (t.incognito || t.discarded || !here || (origin && here !== origin)) continue;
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
  const {sites,defaults,revoked} = await settings();
  for (const o of Object.keys(sites)) {
    if (site(o) !== o || !(await permitted(o))) {
      delete sites[o];
      await chrome.storage.session.remove(key(o));
    }
  }
  await chrome.storage.local.set(revoked ? {sites, defaults:null} : {sites});
  await reconcile(sites, defaults);
}
async function setDefaults(msg, cfg) {
  if (typeof msg.login !== 'boolean' || typeof msg.renew !== 'boolean') return denied();
  const defaults = defaultRule(msg);
  if (defaults && !await hasAll()) return denied();
  if (!defaults) {
    // Disable inherited claims before narrowing the registered script. Never
    // roll this back to "on" if Chrome fails to remove a permission.
    await chrome.storage.local.set({defaults:null});
    refreshTabs(null, false);
    if (await hasAll()) await chrome.permissions.remove({origins:[ALL]});
    await repair();
    return {ok:!await hasAll()};
  }
  try {
    await reconcile(cfg.sites, defaults);
    await chrome.storage.local.set({defaults});
  } catch (err) {
    await reconcile(cfg.sites, cfg.defaults).catch(() => {});
    if (!cfg.defaults) await chrome.permissions.remove({origins:[ALL]}).catch(() => {});
    throw err;
  }
  refreshTabs(null, true);
  return {ok:true};
}
async function control(msg) {
  const cfg = await settings();
  const {sites,overrides,defaults} = cfg;
  if (msg.op === 'defaults') return setDefaults(msg,cfg);
  if (msg.op === 'list') {
    // Only explicit choices appear in the list. Visiting a new host does not
    // write a site record. Query pause state just for visible rows and this tab.
    const explicit = defaults ? {...sites,...overrides} : sites;
    const origins = Object.keys(explicit).filter(o => site(o) === o);
    const current = site(msg.origin);
    const keys = origins.map(key);
    if (current && !origins.includes(current)) keys.push(key(current));
    const guards = await chrome.storage.session.get(keys);
    const rows = origins.map(origin => ({
      origin, ...flags(explicit[origin]), paused: !!guards[key(origin)]?.paused
    }));
    return {ok:true, rows, defaults, paused:!!(current && guards[key(current)]?.paused)};
  }
  const o = msg.origin;
  if (!o || site(o) !== o) return denied();
  if (msg.op === 'resume' && enabled(rule(cfg,o))) {
    if (!(await permitted(o))) return denied();
    await pause(o, false);
    refreshTabs(o, true);
    return {ok: true};
  }
  if (!['set','remove'].includes(msg.op)) return denied();
  const p = flags(msg);
  const enable = msg.op === 'set' && enabled(p);
  if (enable || (defaults && msg.op === 'set')) {
    const t = await chrome.tabs.get(msg.tabId);
    if (!t.active || t.incognito || t.pendingUrl || site(t.url) !== o || !(await permitted(o))) return denied();
  }
  const next = {...sites};
  if (defaults) {
    // Never promote a new global-mode exception into a standalone grant.
    // A negative override survives turning global mode off and back on.
    if (msg.op === 'remove') {
      delete overrides[o];
      delete next[o];
    } else if (enable && Object.hasOwn(sites,o)) {
      next[o] = p;
      delete overrides[o];
    } else {
      delete next[o];
      overrides[o] = p;
    }
    await chrome.storage.local.set({sites:next, overrides});
    refreshTabs(o, enable || msg.op === 'remove');
    return {ok:true};
  }
  if (enable) next[o] = p;
  else delete next[o];
  const clearOverride = Object.hasOwn(overrides,o);
  delete overrides[o];
  try {
    await reconcile(next);
    await chrome.storage.local.set(clearOverride ? {sites:next, overrides} : {sites:next});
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
