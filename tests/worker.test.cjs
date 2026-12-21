// Run with node --test tests/worker.test.cjs. No browser profile, network or npm packages.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const SITE = 'https://portal.example.test';
const OTHER = 'https://other.example.test';
const ALL_HTTPS = 'https://*/*';
const EXT_ID = 'a'.repeat(32);
const CLAIM = { op: 'claim', kind: 'login' };
const RENEW = { op: 'claim', kind: 'renew' };
const STATUS = { op: 'status' };
const enabled = { login: true, renew: true };

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    emit: (...args) => Array.from(listeners, fn => fn(...args))
  };
}

function area(initial = {}) {
  const data = structuredClone(initial);
  return {
    async get(keys = null) {
      if (keys === null) return structuredClone(data);
      const defaults = typeof keys === 'string' ? { [keys]: undefined }
        : Array.isArray(keys) ? Object.fromEntries(keys.map(k => [k, undefined])) : keys;
      const result = {};
      for (const [k, fallback] of Object.entries(defaults)) {
        if (Object.hasOwn(data, k)) result[k] = data[k];
        else if (fallback !== undefined) result[k] = fallback;
      }
      return structuredClone(result);
    },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
    async clear() { for (const key of Object.keys(data)) delete data[key]; },
    async setAccessLevel() {},
    onChanged: event()
  };
}

function fixture({ sites = { [SITE]: enabled }, granted = Object.keys(sites), prepareLocal } = {}) {
  const origins = new Set(granted.map(s => 'https://' + new URL(s).hostname + '/*'));
  const tabs = new Map();
  const win = { id: 1, focused: true, type: 'normal' };
  const chrome = {
    runtime: {
      id: EXT_ID, getURL: file => 'chrome-extension://' + EXT_ID + '/' + file,
      onMessage: event(), onInstalled: event(), onStartup: event(), onSuspend: event(),
      onConnect: event()
    },
    storage: { local: area({ sites }), session: area(), onChanged: event() },
    permissions: {
      async contains(request) {
        // A broad grant covers each HTTPS host. The inverse is never true.
        return Boolean(request.origins?.length) && request.origins.every(o =>
          origins.has(o) || (origins.has(ALL_HTTPS) && o.startsWith('https://')));
      },
      async getAll() { return { origins: [...origins], permissions: ['activeTab', 'storage', 'scripting'] }; },
      async remove(req) { return req.origins.every(o => origins.delete(o)); },
      onRemoved: event(), onAdded: event()
    },
    tabs: {
      async get(id) {
        if (!tabs.has(id)) throw new Error('No tab with id ' + id);
        return structuredClone(tabs.get(id));
      },
      async query(filter) {
        return structuredClone([...tabs.values()].filter(t =>
          (!filter.active || t.active) && (!filter.windowId || t.windowId === filter.windowId) &&
          (!filter.lastFocusedWindow || win.focused)));
      },
      async sendMessage() {},
      onRemoved: event(), onUpdated: event(), onActivated: event()
    },
    windows: {
      async get() { return { ...win }; },
      async getLastFocused() { return { ...win }; },
      onFocusChanged: event()
    },
    scripting: {
      async getRegisteredContentScripts() { return []; }, async registerContentScripts() {},
      async unregisterContentScripts() {}, async updateContentScripts() {}, async executeScript() { return []; }
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} }
  };
  // Browser API shape must be in place before the worker's top-level code runs.
  prepareLocal?.(chrome.storage.local);
  const context = {
    chrome, console, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    crypto: webcrypto, structuredClone, btoa, atob
  };
  context.self = context;
  context.importScripts = (...scripts) => {
    for (const file of scripts) {
      const filename = path.resolve(__dirname, '../extension', file);
      vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.importScripts('worker.js');

  function sender(origin = SITE, id = 1) {
    const url = origin + '/login';
    const tab = { id, windowId: 1, url, active: true, incognito: false, status: 'complete' };
    tabs.set(id, tab);
    return { id: EXT_ID, frameId: 0, tab: { ...tab }, origin, url,
      documentId: webcrypto.randomUUID(), documentLifecycle: 'active' };
  }

  function send(message, from = sender()) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Missing response to ' + message.op)), 1200);
      function respond(data) { clearTimeout(timer); resolve(structuredClone(data)); }
      const returns = chrome.runtime.onMessage.emit(structuredClone(message), structuredClone(from), respond);
      for (const r of returns) if (r?.then) r.then(respond, reject);
      if (!returns.some(r => r === true || r?.then)) respond(undefined);
    });
  }

  return { send, sender, tabs, win, origins, chrome };
}

test('status reflects independent site switches and claims respect them', async () => {
  for (const login of [false, true]) {
    const f = fixture({ sites: { [SITE]: { login, renew: !login } } });
    const s = await f.send(STATUS);
    assert.equal(s.ok, true);
    assert.equal(s.login, login);
    assert.equal(s.renew, !login);
    assert.equal(s.paused, false);
    assert.notEqual((await f.send(login ? RENEW : CLAIM))?.ok, true);
    assert.equal((await f.send(login ? CLAIM : RENEW)).ok, true);
  }
});

test('a saved preference without Chrome permission does not authorize a claim', async () => {
  const f = fixture();
  assert.equal((await f.send(STATUS)).login, true);
  f.origins.clear();
  for (const msg of [CLAIM, RENEW]) assert.notEqual((await f.send(msg))?.ok, true);
});

test('a host grant without a site rule cannot authorize an arbitrary origin or port', async () => {
  const f = fixture({ granted: [SITE, OTHER] });
  for (const origin of [OTHER, SITE + ':9443', 'http://portal.example.test', 'https://sub.portal.example.test']) {
    const from = f.sender(origin);
    for (const msg of [CLAIM, RENEW]) assert.notEqual((await f.send(msg, from))?.ok, true, origin);
  }
  assert.equal((await f.send(CLAIM)).ok, true);
});

test('an explicitly configured HTTPS port works only on that origin', async () => {
  const origin = SITE + ':8443';
  const f = fixture({ sites: { [origin]: enabled } });
  assert.notEqual((await f.send(CLAIM, f.sender(SITE)))?.ok, true);
  assert.equal((await f.send(CLAIM, f.sender(origin))).ok, true);
});

test('non-top-frame, foreign extension and unknown operation are rejected', async () => {
  const f = fixture();
  const page = f.sender();
  for (const patch of [{ frameId: 7 }, { id: 'b'.repeat(32) }, { tab: undefined }]) {
    assert.notEqual((await f.send(CLAIM, { ...page, ...patch }))?.ok, true);
  }
  assert.notEqual((await f.send({ op: 'claim', kind: 'other' }, page))?.ok, true);
  assert.equal((await f.send(CLAIM, page)).ok, true);
});

test('an old tab snapshot cannot authorize a background or navigated tab', async () => {
  for (const msg of [CLAIM, RENEW]) {
    const f = fixture();
    const page = f.sender();
    const tab = f.tabs.get(page.tab.id);
    tab.active = false;
    assert.notEqual((await f.send(msg, page))?.ok, true);
    tab.active = true;
    f.win.focused = false;
    assert.notEqual((await f.send(msg, page))?.ok, true);
    f.win.focused = true;
    tab.url = OTHER + '/home';
    assert.notEqual((await f.send(msg, page))?.ok, true);
  }
});

test('simultaneous claims and immediate reloads share one cooldown per origin', async () => {
  for (const msg of [CLAIM, RENEW]) {
    const f = fixture({ sites: { [SITE]: enabled, [OTHER]: enabled } });
    const first = f.sender(SITE, 1);
    const claims = await Promise.all(Array.from({ length: 8 }, () => f.send(msg, first)));
    assert.equal(claims.filter(r => r?.ok === true).length, 1);
    f.tabs.get(1).active = false;
    assert.notEqual((await f.send(msg, f.sender(SITE, 2)))?.ok, true);
    f.tabs.get(2).active = false;
    assert.equal((await f.send(msg, f.sender(OTHER, 3))).ok, true);
  }
});

test('manual sign-out pauses login and renewal across tabs only for the same origin', async () => {
  const f = fixture({ sites: { [SITE]: enabled, [OTHER]: enabled } });
  await f.send({ op: 'logout' }, f.sender());
  f.tabs.get(1).active = false;
  const next = f.sender(SITE, 2);
  assert.equal((await f.send(STATUS, next)).paused, true);
  for (const msg of [CLAIM, RENEW]) assert.notEqual((await f.send(msg, next))?.ok, true);
  f.tabs.get(2).active = false;
  assert.equal((await f.send(CLAIM, f.sender(OTHER, 3))).ok, true);
});

const pop = {id: EXT_ID, url: 'chrome-extension://' + EXT_ID + '/popup.html'};
const SET = {op:'set', origin:SITE, tabId:1, login:true, renew:false};

test('only popup may add a site, only after grant and with a matching active tab', async () => {
  const f=fixture({sites:{}});
  const page=f.sender();
  assert.equal((await f.send(SET,pop)).ok,false);
  f.origins.add(SITE+'/*');
  assert.equal((await f.send(SET,page)).ok,false);
  f.tabs.get(1).url = OTHER;
  assert.equal((await f.send(SET,pop)).ok,false);
  f.tabs.get(1).url = SITE+'/login?arbitrary=1';
  assert.equal((await f.send(SET,pop)).ok,true);
  assert.deepEqual(await f.chrome.storage.local.get('sites'),{sites:{[SITE]:{login:true,renew:false,delay:1}}});
  assert.equal((await f.send({op:'list'},pop)).rows.length,1);
  assert.equal((await f.send({op:'list'},page)).ok,false);
});

test('registration uses only exact HTTPS hosts, final removal releases permission', async () => {
  const f=fixture({sites:{},granted:[SITE]});
  f.sender();
  const scripts = new Map();
  f.chrome.scripting.getRegisteredContentScripts=async()=>[...scripts.values()];
  f.chrome.scripting.registerContentScripts=async arr=>arr.forEach(v=>scripts.set(v.id,structuredClone(v)));
  f.chrome.scripting.unregisterContentScripts=async spec=>spec.ids.forEach(id=>scripts.delete(id));
  assert.equal((await f.send(SET,pop)).ok,true);
  const spec=[...scripts.values()][0];
  assert.deepEqual(spec.matches,[SITE+'/*']);
  assert.deepEqual(spec.js,['content.js']);
  assert.equal(spec.allFrames,false);
  assert.equal(spec.world,'ISOLATED');
  assert.equal((await f.send({...SET,login:false},pop)).ok,true);
  assert.equal(scripts.size,0);
  assert.equal(f.origins.size,0);
  assert.deepEqual(await f.chrome.storage.local.get('sites'),{sites:{}});
});

test('one port removal must not revoke the other port', async () => {
  const alt=SITE+':9443';
  const f=fixture({sites:{[SITE]:enabled,[alt]:enabled}});
  assert.equal((await f.send({op:'remove',origin:alt},pop)).ok,true);
  assert.equal(f.origins.has(SITE+'/*'),true);
  assert.equal((await f.send(CLAIM,f.sender(alt))).ok,false);
  assert.equal((await f.send(CLAIM,f.sender(SITE))).ok,true);
});

test('a paused origin can only be resumed by the popup', async () => {
  const f=fixture();
  const s=f.sender();
  const resume={op:'resume',origin:SITE};
  await f.send({op:'logout'},s);
  assert.equal((await f.send(resume,s)).ok,false);
  assert.equal((await f.send(CLAIM,s)).ok,false);
  assert.equal((await f.send(resume,pop)).ok,true);
  assert.equal((await f.send(CLAIM,s)).ok,true);
});

test('failed script registration rolls back both configuration and optional permission', async () => {
  const f=fixture({sites:{},granted:[SITE]});
  f.sender();
  f.chrome.scripting.registerContentScripts=async()=>{throw Error('no');};
  assert.equal((await f.send(SET,pop)).ok,false);
  assert.equal(f.origins.size,0);
  assert.deepEqual(await f.chrome.storage.local.get('sites'),{sites:{}});
});

// Stand up another worker instance over the same mocked browser state. This
// keeps time deterministic and exercises startup without editing production JS.
function restartWorker(f, clock = { now: 1_800_000_000_000 }) {
  const { chrome } = f;
  chrome.runtime.onMessage = event();
  chrome.runtime.onStartup = event();
  chrome.runtime.onInstalled = event();
  chrome.permissions.onRemoved = event();
  const context = vm.createContext({
    chrome, console, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    crypto: webcrypto, structuredClone, btoa, atob, Date: class extends Date {
      static now() { return clock.now; }
    }
  });
  context.self = context;
  context.importScripts = (...names) => {
    for (const name of names) {
      const filename = path.resolve(__dirname, '../extension', name);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, {filename});
    }
  };
  context.importScripts('worker.js');
  return clock;
}

for (const shape of ['missing', 'non-callable']) {
  test('local.setAccessLevel ' + shape + ': popup and guarded actions survive install and restart', async () => {
    const f = fixture({sites:{}, prepareLocal(local) {
      if (shape === 'missing') delete local.setAccessLevel;
      else local.setAccessLevel = {};
    }});
    const list = async () => {
      const reply = await f.send({op:'list'}, pop);
      assert.equal(reply.ok, true);
      return reply.rows;
    };
    f.chrome.runtime.onInstalled.emit({reason:'install'});
    assert.deepEqual(await list(), []);
    const page = f.sender();
    const settings = {...enabled, delay:0};
    assert.equal((await f.send({...SET, ...settings}, pop)).ok, false);
    f.origins.add(SITE+'/*');
    assert.equal((await f.send({...SET, ...settings}, pop)).ok, true);
    assert.deepEqual(await list(), [{origin:SITE, ...settings, paused:false}]);
    assert.equal((await f.send({op:'list'}, page)).ok, false);
    for (const action of [CLAIM, RENEW]) assert.equal((await f.send(action, page)).ok, true);
    assert.equal((await f.send({op:'logout'}, page)).ok, true);

    const clock = restartWorker(f, {now:Date.now()});
    f.chrome.runtime.onStartup.emit();
    assert.deepEqual(await list(), [{origin:SITE, ...settings, paused:true}]);
    const next = f.sender();
    assert.deepEqual(await f.send(STATUS, next), {ok:true, ...settings, paused:true});
    assert.equal((await f.send({op:'resume', origin:SITE}, pop)).ok, true);
    for (const action of [CLAIM, RENEW]) assert.equal((await f.send(action, next)).ok, false);
    clock.now += 120000;
    for (const action of [CLAIM, RENEW]) assert.equal((await f.send(action, next)).ok, true);

    f.origins.clear();
    f.chrome.permissions.onRemoved.emit({origins:[SITE+'/*']});
    assert.deepEqual(await list(), []);
    assert.deepEqual(await f.chrome.storage.session.get(), {});
    for (const action of [CLAIM, RENEW]) assert.equal((await f.send(action, next)).ok, false);
  });
}

test('local.setAccessLevel supported: request TRUSTED_CONTEXTS on both worker starts', async () => {
  const calls = [];
  const gate = Promise.withResolvers();
  const f = fixture({prepareLocal(local) {
    local.setAccessLevel = async function(options) {
      assert.equal(this, local);
      calls.push(structuredClone(options));
      await gate.promise;
    };
  }});
  // Register listeners synchronously, but do not expose settings or grant an
  // action while the browser is still applying the access restriction.
  let replies = 0;
  const pending = [f.send({op:'list'}, pop), f.send(CLAIM)].map(p => p.then(r => {replies++; return r;}));
  await new Promise(setImmediate);
  const early = replies;
  gate.resolve();
  assert.deepEqual((await Promise.all(pending)).map(r => r.ok), [true, true]);
  assert.equal(early, 0);
  restartWorker(f);
  assert.equal((await f.send(STATUS)).ok, true);
  assert.deepEqual(calls, [{accessLevel:'TRUSTED_CONTEXTS'}, {accessLevel:'TRUSTED_CONTEXTS'}]);
});

for (const failure of ['throws', 'rejects']) {
  test('local.setAccessLevel ' + failure + ': reject actions until protection recovers without replay', async () => {
    let unavailable = true;
    const f = fixture({prepareLocal(local) {
      local.setAccessLevel = () => {
        if (!unavailable) return Promise.resolve();
        const err = Error('simulated protection failure');
        if (failure === 'throws') throw err;
        return Promise.reject(err);
      };
    }});
    // Let an early rejection surface even when no popup has yet connected.
    await new Promise(setImmediate);
    const page = f.sender();
    let injections = 0;
    f.chrome.scripting.executeScript = async () => { injections++; };
    for (const msg of [{op:'list'}, SET]) {
      assert.deepEqual(await f.send(msg, pop), {ok:false, reason:'storage-protection'});
    }
    for (const msg of [STATUS, CLAIM, RENEW]) {
      assert.deepEqual(await f.send(msg, page), {ok:false});
    }
    unavailable = false;
    assert.deepEqual((await f.send({op:'list'}, pop)).rows, [{origin:SITE, ...enabled, delay:1, paused:false}]);
    assert.equal(injections, 0);
    assert.deepEqual(await f.chrome.storage.local.get(), {sites:{[SITE]:enabled}});
    assert.deepEqual(await f.chrome.storage.session.get(), {});
    assert.equal((await f.send(CLAIM, page)).ok, true);
  });
}

for (const [action, duration] of [[CLAIM, 120000], [RENEW, 60000]]) {
  test(action.kind + ': shared cooldown ends exactly at ' + duration + ' ms', async () => {
    const f = fixture(), clock = restartWorker(f);
    const first = f.sender(SITE, 1);
    assert.equal((await f.send(action, first)).ok, true);
    f.tabs.get(1).active = false;
    const next = f.sender(SITE, 2);
    f.tabs.get(2).windowId = 2;
    f.chrome.windows.get = async id => ({id, focused: id === 2});
    clock.now += duration - 1;
    assert.equal((await f.send(action, next)).ok, false);
    clock.now++;
    assert.equal((await f.send(action, next)).ok, true);
    assert.equal((await f.send(action, next)).ok, false);
  });
}

test('a single document cannot claim login twice even after cooldown; renewal may repeat', async () => {
  const f = fixture(), clock = restartWorker(f), s = f.sender();
  for (const action of [CLAIM, RENEW]) assert.equal((await f.send(action, s)).ok, true);
  clock.now += 600000;
  assert.equal((await f.send(CLAIM, s)).ok, false);
  assert.equal((await f.send(RENEW, s)).ok, true);
  assert.equal((await f.send(CLAIM, f.sender())).ok, true);
});

test('rolling the system clock back must not unlock a second login', async () => {
  const f = fixture(), clock = restartWorker(f);
  assert.equal((await f.send(CLAIM)).ok, true);
  clock.now -= 3600000;
  assert.equal((await f.send(CLAIM)).ok, false);
});

test('changing window focus during the session does not consume the inactive window’s slot', async () => {
  const f = fixture(), a = f.sender(SITE, 1), b = f.sender(SITE, 2);
  f.tabs.get(2).windowId = 2;
  let currentWindow = 1;
  f.chrome.windows.get = async id => ({id, focused: id === currentWindow});
  assert.equal((await f.send(CLAIM,b)).ok, false);
  currentWindow = 2;
  assert.equal((await f.send(CLAIM,a)).ok, false);
  assert.equal((await f.send(CLAIM,b)).ok, true);
  currentWindow = 1;
  assert.equal((await f.send(CLAIM,a)).ok, false);
});

test('closing, navigating or switching to a private tab blocks both actions', async () => {
  for (const action of [CLAIM, RENEW]) {
    const f = fixture(), s = f.sender(), t = f.tabs.get(1);
    t.incognito = true;
    assert.equal((await f.send(action, s)).ok, false);
    t.incognito = false;
    t.pendingUrl = OTHER + '/home';
    assert.equal((await f.send(action, s)).ok, false);
    f.tabs.delete(1);
    assert.equal((await f.send(action, s)).ok, false);
    assert.equal((await f.send(action, f.sender())).ok, true);
  }
});

test('noncanonical, unsupported and credential-bearing URLs are rejected', async () => {
  for (const name of ['http://portal.example.test', 'https://chromewebstore.google.com',
    'https://chrome.google.com', 'https://*.example.test', 'not-a-url',
    'https://demo:unused@portal.example.test', SITE + '/other', SITE + '?extra=1']) {
    const f = fixture({sites:{}, granted:[SITE]});
    const s = f.sender();
    s.url = name;
    f.tabs.get(1).url = name;
    assert.equal((await f.send({...SET,origin:name},pop)).ok, false, name);
    assert.equal((await f.send(CLAIM,s)).ok, false, name);
    assert.deepEqual(await f.chrome.storage.local.get(), {sites:{}});
  }
});

test('origin mismatch, missing document ID or an incognito sender cannot pause a site', async () => {
  const f = fixture(), s = f.sender();
  for (const patch of [{origin: OTHER}, {documentId: ''}, {url:'https://example.invalid/login'},
    {tab:{...s.tab,incognito:true}}, {tab:{...s.tab,url:OTHER + '/login'}}, {tab:{...s.tab,id:'1'}}]) {
    for (const message of [CLAIM,RENEW,{op:'logout'}])
      assert.equal((await f.send(message, {...s,...patch})).ok, false);
  }
  assert.equal((await f.send(STATUS,s)).paused, false);
  assert.deepEqual(await f.chrome.storage.session.get(), {});
});

test('content message cannot select a different origin or execute popup commands', async () => {
  const f = fixture({sites:{[SITE]:enabled,[OTHER]:enabled}}), s = f.sender(SITE,1);
  const other = f.sender(OTHER,2);
  for (const op of ['list','set','remove','resume'])
    assert.equal((await f.send({op,origin:OTHER,tabId:2,login:true,renew:true},s)).ok, false);
  assert.equal((await f.send({...CLAIM,origin:OTHER,tabId:2},s)).ok, true);
  assert.equal((await f.send({op:'logout',origin:OTHER,tabId:2},s)).ok, true);
  assert.equal((await f.send(STATUS,s)).paused, true);
  assert.equal((await f.send(STATUS,other)).paused, false);
  assert.equal((await f.send(CLAIM,other)).ok, true);
});

test('two ports on the same HTTPS host have independent pause and cooldown state', async () => {
  const alt = SITE + ':8443';
  const f = fixture({sites:{[SITE]:enabled,[alt]:enabled}});
  const a = f.sender(SITE,1), b = f.sender(alt,2);
  assert.equal((await f.send(CLAIM,a)).ok, true);
  await f.send({op:'logout'},a);
  assert.equal((await f.send(CLAIM,b)).ok, true);
  assert.equal((await f.send(RENEW,b)).ok, true);
  assert.equal((await f.send(RENEW,a)).ok, false);
  assert.equal((await f.send({op:'resume',origin:SITE},pop)).ok, true);
  assert.equal((await f.send(CLAIM,f.sender(SITE,3))).ok, false);
  assert.equal((await f.send(RENEW,a)).ok, true);
});

test('queue order preserves sign-out before concurrent login and renewal attempts', async () => {
  const f=fixture(), s=f.sender(), alt=f.sender(SITE,2);
  const results=await Promise.all([f.send({op:'logout'},s), f.send(CLAIM,alt), f.send(RENEW,s)]);
  assert.deepEqual(results.map(x=>x.ok), [true,false,false]);
  assert.equal((await f.send(STATUS,alt)).paused, true);
});

test('pausing survives worker suspension; a new browser session restores only settings', async () => {
  const f=fixture();
  const clock=restartWorker(f);
  const s=f.sender();
  await f.send(CLAIM,s);
  await f.send({op:'logout'},s);
  restartWorker(f,clock);
  assert.equal((await f.send(STATUS,s)).paused, true);
  assert.equal((await f.send({op:'resume',origin:SITE},pop)).ok, true);
  assert.equal((await f.send(CLAIM,f.sender())).ok, false);
  await f.send({op:'logout'},s);
  await f.chrome.storage.session.clear();
  restartWorker(f,clock);
  f.chrome.runtime.onStartup.emit();
  const next=f.sender();
  assert.deepEqual(await f.send(STATUS,next), {ok:true,...enabled,delay:1,paused:false});
  assert.equal((await f.send(CLAIM,next)).ok, true);
});

test('permission removal event purges settings, session guard and registration for that host only', async () => {
  const f=fixture({sites:{[SITE]:enabled,[OTHER]:enabled}});
  let script;
  f.chrome.scripting.getRegisteredContentScripts=async()=>script?[script]:[];
  f.chrome.scripting.registerContentScripts=async specs=>{script=structuredClone(specs[0]);};
  f.chrome.scripting.updateContentScripts=async specs=>Object.assign(script,structuredClone(specs[0]));
  f.chrome.runtime.onInstalled.emit({reason:'update'});
  const a=f.sender(SITE,1), b=f.sender(OTHER,2);
  await f.send(CLAIM,a);
  await f.send(CLAIM,b);
  assert.deepEqual(script.matches,[OTHER+'/*',SITE+'/*'].sort());
  f.origins.delete(SITE+'/*');
  f.chrome.permissions.onRemoved.emit({origins:[SITE+'/*']});
  const result=await f.send({op:'list'},pop);
  assert.deepEqual(result.rows,[{origin:OTHER,...enabled,delay:1,paused:false}]);
  assert.deepEqual(script.matches,[OTHER+'/*']);
  assert.equal(JSON.stringify(await f.chrome.storage.session.get()).includes(SITE),false);
  assert.equal((await f.send(CLAIM,f.sender(OTHER,3))).ok,false);
  f.origins.add(SITE+'/*');
  assert.equal((await f.send(STATUS,a)).ok,false);
});

test('refreshing a site injects only into matching, non-discarded, ordinary tabs', async () => {
  const f=fixture({sites:{},granted:[SITE]});
  for(const [i,o] of [SITE,SITE,OTHER,SITE+':9999',SITE,SITE].entries()) f.sender(o,i+1);
  f.tabs.get(2).active=false;
  f.tabs.get(5).discarded=true;
  f.tabs.get(6).incognito=true;
  const ids=[],notifications=[];
  f.chrome.scripting.executeScript=async spec=>{
    assert.deepEqual(structuredClone(spec.files),['content.js']);
    assert.equal(spec.world,'ISOLATED');
    ids.push(spec.target.tabId);
  };
  f.chrome.tabs.sendMessage=async(id,msg,opts)=>notifications.push([id,opts.frameId]);
  assert.equal((await f.send(SET,pop)).ok,true);
  await new Promise(setImmediate);
  assert.deepEqual(ids,[1,2]);
  notifications.length=0;
  assert.equal((await f.send({op:'remove',origin:SITE},pop)).ok,true);
  await new Promise(setImmediate);
  assert.deepEqual(notifications,[[1,0],[2,0]]);
});

// Hold one Chrome call until the test explicitly releases it. Subsequent calls
// are healthy, so the test detects dependencies on the stalled operation only.
function holdNext(t, api, method) {
  const original = api[method];
  const {promise, resolve} = Promise.withResolvers();
  let started = false;
  api[method] = async function(...args) {
    api[method] = original;
    started = true;
    await promise;
    return original.apply(this, args);
  };
  t.after(resolve);
  return {
    async assertStarted() {
      await new Promise(setImmediate);
      assert.ok(started, method + ' was never called');
    },
    release: resolve
  };
}

for (const method of ['executeScript', 'sendMessage']) {
  test('pending ' + method + ' cannot block settings, revocation or re-enabling', async t => {
    const injecting = method === 'executeScript';
    const f = fixture({sites: injecting ? {} : {[SITE]: enabled}, granted: [SITE]});
    const page = f.sender();
    const gate = holdNext(t, injecting ? f.chrome.scripting : f.chrome.tabs, method);
    const list = async () => (await f.send({op:'list'}, pop)).rows;
    const remove = {op:'remove', origin:SITE};

    assert.ok((await f.send(injecting ? SET : remove, pop)).ok);
    await gate.assertStarted();
    if (injecting) {
      assert.equal((await list())[0].origin, SITE);
      assert.equal((await f.send(STATUS, page)).login, true);
      assert.ok((await f.send({...SET, delay:0}, pop)).ok);
      assert.equal((await f.send(STATUS, page)).delay, 0);
      assert.ok((await f.send({...SET, login:false}, pop)).ok);
    }
    assert.deepEqual(await list(), []);
    assert.equal(f.origins.has(SITE+'/*'), false);
    assert.equal((await f.send(STATUS, page)).ok, false);
    assert.equal((await f.send(CLAIM, page)).ok, false);

    f.origins.add(SITE+'/*');
    assert.ok((await f.send({...SET, delay:7}, pop)).ok);
    assert.equal((await f.send(STATUS, page)).delay, 7);
    assert.deepEqual(await list(), [{origin:SITE, login:true, renew:false, delay:7, paused:false}]);
    gate.release();
    await new Promise(setImmediate);
    assert.equal((await f.send(STATUS, page)).delay, 7);
  });
}

test('Chrome can revoke a site while its resume injection is still pending', async t => {
  const f = fixture(), page = f.sender();
  assert.ok((await f.send({op:'logout'}, page)).ok);
  const gate = holdNext(t, f.chrome.scripting, 'executeScript');
  assert.ok((await f.send({op:'resume', origin:SITE}, pop)).ok);
  await gate.assertStarted();
  assert.equal((await f.send(STATUS, page)).paused, false);
  f.origins.clear();
  f.chrome.permissions.onRemoved.emit({origins:[SITE+'/*']});
  assert.deepEqual((await f.send({op:'list'}, pop)).rows, []);
  assert.equal((await f.send(CLAIM, page)).ok, false);
  gate.release();
  await new Promise(setImmediate);
  assert.deepEqual(await f.chrome.storage.local.get('sites'), {sites:{}});
  assert.deepEqual(await f.chrome.storage.session.get(), {});
  assert.equal((await f.send(STATUS, page)).ok, false);
});

for (const request of [STATUS, CLAIM]) {
  test('popup list still responds during a pending ' + request.op + ' check', async t => {
    const f = fixture(), page = f.sender();
    const gate = request === STATUS ? holdNext(t, f.chrome.permissions, 'contains')
      : holdNext(t, f.chrome.windows, 'get');
    const pending = Promise.allSettled([f.send(request, page)]);
    try {
      await gate.assertStarted();
      const reply = await f.send({op:'list'}, pop);
      assert.deepEqual(reply.rows, [{origin:SITE, ...enabled, delay:1, paused:false}]);
    } finally {
      gate.release();
      await pending;
    }
    const [result] = await pending;
    assert.equal(result.value?.ok, true);
  });
}

test('the worker stores no page path, query string, hash or extra message fields', async () => {
  const f=fixture({sites:{},granted:[SITE]});
  const s=f.sender();
  s.url=s.tab.url=f.tabs.get(1).url=SITE+'/path-marker?q=query-marker#hash-marker';
  const extras={otherField:'extra-marker',text:'input-marker'};
  assert.equal((await f.send({...SET,...extras},pop)).ok,true);
  assert.equal((await f.send({...CLAIM,...extras},s)).ok,true);
  await f.send({op:'logout',...extras},s);
  const stored=await Promise.all([f.chrome.storage.local.get(),f.chrome.storage.session.get(),
    f.send({op:'list'},pop),f.send(STATUS,s)]);
  assert.doesNotMatch(JSON.stringify(stored),/-marker/);
  assert.deepEqual(stored[0],{sites:{[SITE]:{login:true,renew:false,delay:1}}});
  assert.deepEqual(stored[3],{ok:true,login:true,renew:false,delay:1,paused:true});
});

test('storage failure cannot authorize an action or block future requests', async () => {
  const f=fixture(),s=f.sender(),store=f.chrome.storage.session;
  const save=store.set;
  store.set=async()=>{throw Error('simulated storage failure');};
  assert.equal((await f.send(CLAIM,s)).ok,false);
  assert.deepEqual(await store.get(),{});
  store.set=save;
  assert.equal((await f.send(CLAIM,s)).ok,true);
});

test('permission withdrawal during a foreground lookup cancels the pending claim', async () => {
  const f=fixture(), s=f.sender();
  const original=f.chrome.windows.get;
  f.chrome.windows.get=async id=>{
    f.origins.clear();
    f.chrome.permissions.onRemoved.emit({origins:[SITE+'/*']});
    return original(id);
  };
  const result=await f.send(CLAIM,s);
  assert.equal(result.ok,false);
});

test('inactive Chrome document lifecycle cannot authorize login or renewal', async () => {
  for (const documentLifecycle of ['prerender','cached','pending_deletion']) {
    for (const action of [CLAIM,RENEW]) {
      const f=fixture(),s=f.sender();
      const result=await f.send(action,{...s,documentLifecycle});
      assert.equal(result.ok,false,documentLifecycle+' '+action.kind);
    }
  }
});

test('delay accepts every integer from 0 to 10 and survives restart per origin', async () => {
  const alt = SITE + ':8443';
  const f = fixture({sites:{[SITE]:enabled,[alt]:{...enabled,delay:8}}});
  const a = f.sender(SITE,1), b = f.sender(alt,2);
  for (let delay = 0; delay <= 10; delay++) {
    assert.equal((await f.send({...SET,delay},pop)).ok,true);
    assert.equal((await f.chrome.storage.local.get('sites')).sites[SITE].delay,delay);
    restartWorker(f);
    assert.equal((await f.send(STATUS,a)).delay,delay);
    assert.equal((await f.send(STATUS,b)).delay,8);
    const {rows} = await f.send({op:'list'},pop);
    assert.equal(rows.find(r => r.origin === SITE).delay,delay);
    assert.equal(rows.find(r => r.origin === alt).delay,8);
  }
});

test('missing delay uses 1 second, malformed settings retain 3 seconds', async () => {
  for (const delay of [undefined,null,false,true,'','0','1',[],{},-1,11,0.5,NaN,Infinity]) {
    const setting = delay === undefined ? {} : {delay};
    const expected = delay === undefined ? 1 : 3;
    const f = fixture({sites:{[SITE]:{...enabled,...setting}}});
    const page = f.sender();
    assert.equal((await f.send(STATUS,page)).delay,expected);
    assert.equal((await f.send({op:'list'},pop)).rows[0].delay,expected);
    assert.equal((await f.send({...SET,...setting},pop)).ok,true);
    assert.equal((await f.chrome.storage.local.get('sites')).sites[SITE].delay,expected);
  }
});

const DEFAULTS = {op:'defaults', login:true, renew:true};
const OFF = {op:'defaults', login:false, renew:false};
const listFor = (f, origin = SITE) => f.send({op:'list', origin}, pop);
function globalFixture(sites = {}) {
  const f = fixture({sites});
  f.origins.add(ALL_HTTPS);
  return f;
}

test('defaults need both a popup decision and the all-HTTPS grant', async () => {
  const f = fixture({sites:{}, granted:[SITE, OTHER]});
  assert.equal((await f.send(DEFAULTS,pop)).ok,false);
  assert.equal((await f.send(CLAIM)).ok,false);
  f.origins.add(ALL_HTTPS);
  f.chrome.permissions.onAdded.emit({origins:[ALL_HTTPS]});
  const page = f.sender();
  for (const from of [page, {...pop, id:'b'.repeat(32)}]) {
    assert.equal((await f.send(DEFAULTS,from)).ok,false);
  }
  assert.equal((await listFor(f)).defaults,null);
  for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action,page)).ok,false);
});

test('new sites inherit independent switches and a one-second grace period, without visit records', async () => {
  for (const login of [true,false]) {
    const f = globalFixture();
    const policy = {login,renew:!login,delay:1};
    assert.equal((await f.send({op:'defaults',login,renew:!login},pop)).ok,true);
    const before = await f.chrome.storage.local.get();
    for (const origin of [SITE, OTHER, SITE+':8443']) {
      const page = f.sender(origin);
      const status = await f.send(STATUS,page);
      assert.equal(status.ok,true);
      assert.equal(status.delay,1);
      assert.equal(status.login,login);
      assert.equal(status.renew,!login);
      const view = await listFor(f,origin);
      assert.deepEqual(view.defaults,policy);
      assert.deepEqual(view.rows,[]);
    }
    assert.deepEqual(await f.chrome.storage.local.get(),before);
    assert.deepEqual(await f.chrome.storage.session.get(),{});
    assert.equal((await f.send(CLAIM)).ok,login);
    assert.equal((await f.send(RENEW)).ok,!login);
  }
});

test('global registration is HTTPS-only, isolated, top-frame and removed on shutdown', async () => {
  const f = globalFixture();
  let registered;
  f.chrome.scripting.getRegisteredContentScripts = async () => registered ? [registered] : [];
  f.chrome.scripting.registerContentScripts = async ([spec]) => { registered = structuredClone(spec); };
  f.chrome.scripting.unregisterContentScripts = async spec => {
    if (spec.ids.includes(registered.id)) registered = undefined;
  };
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  assert.deepEqual(registered.matches,[ALL_HTTPS]);
  assert.deepEqual(registered.js,['content.js']);
  assert.equal(registered.world,'ISOLATED');
  assert.equal(registered.allFrames,false);
  const page = f.sender();
  assert.equal((await f.send(OFF,page)).ok,false);
  assert.equal((await f.send(OFF,pop)).ok,true);
  assert.equal(registered,undefined);
  assert.equal(f.origins.has(ALL_HTTPS),false);
  assert.equal((await listFor(f)).defaults,null);
  for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action,page)).ok,false);
});

test('existing site choices and delays override defaults, including after a worker restart', async () => {
  const f = globalFixture({[SITE]:{login:true,renew:false,delay:9}});
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  assert.equal((await f.send({op:'defaults',login:false,renew:true},pop)).ok,true);
  restartWorker(f);
  f.chrome.runtime.onStartup.emit();
  assert.deepEqual((await listFor(f)).defaults,{login:false,renew:true,delay:1});
  const site = f.sender();
  assert.equal((await f.send(STATUS,site)).delay,9);
  assert.equal((await f.send(CLAIM,site)).ok,true);
  assert.equal((await f.send(RENEW,site)).ok,false);
  const other = f.sender(OTHER);
  assert.equal((await f.send(CLAIM,other)).ok,false);
  assert.equal((await f.send(RENEW,other)).ok,true);
});

test('turning both switches off excludes just this origin until the popup resets its override', async () => {
  const f = globalFixture();
  const page = f.sender();
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  assert.equal((await f.send({...SET,login:false,renew:false},pop)).ok,true);
  restartWorker(f);
  f.chrome.runtime.onStartup.emit();
  for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action,page)).ok,false);
  for (const [i,origin] of [OTHER,SITE+':9443'].entries()) {
    assert.equal((await f.send(CLAIM,f.sender(origin,i+2))).ok,true);
  }
  assert.equal(f.origins.has(ALL_HTTPS),true);
  const reset = {op:'remove',origin:SITE};
  assert.equal((await f.send(reset,page)).ok,false);
  assert.equal((await f.send(CLAIM,page)).ok,false);
  assert.equal((await f.send(reset,pop)).ok,true);
  assert.equal((await f.send(CLAIM,page)).ok,true);
  assert.equal((await f.send(RENEW,page)).ok,true);
  assert.equal(f.origins.has(ALL_HTTPS),true);
  assert.deepEqual((await listFor(f)).rows,[]);
});

test('inherited sites keep per-origin sign-out pauses and cooldowns across tabs', async () => {
  const f = globalFixture();
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  const first = f.sender(SITE,1);
  assert.equal((await f.send(CLAIM,first)).ok,true);
  assert.equal((await f.send({op:'logout'},first)).ok,true);
  f.tabs.get(1).active=false;
  const next = f.sender(SITE,2);
  assert.equal((await f.send(STATUS,next)).paused,true);
  assert.equal((await f.send(RENEW,next)).ok,false);
  assert.equal((await f.send({op:'resume',origin:SITE},pop)).ok,true);
  assert.equal((await f.send(CLAIM,next)).ok,false);
  assert.equal((await f.send(RENEW,next)).ok,true);
  assert.equal((await f.send(CLAIM,f.sender(OTHER,3))).ok,true);
});

test('a wildcard cannot override transport, protected pages, tab identity or foreground checks', async () => {
  const f = globalFixture();
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  for (const origin of ['http://example.test','https://chromewebstore.google.com','https://chrome.google.com']) {
    for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action,f.sender(origin))).ok,false);
  }
  const page = f.sender();
  for (const patch of [{frameId:1},{origin:OTHER},{documentId:''},{tab:{...page.tab,incognito:true}}]) {
    for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action,{...page,...patch})).ok,false);
  }
  f.win.focused=false;
  assert.equal((await f.send(CLAIM,page)).ok,false);
  f.win.focused=true;
  f.tabs.get(1).url=OTHER+'/login';
  assert.equal((await f.send(RENEW,page)).ok,false);
  assert.deepEqual(await f.chrome.storage.session.get(),{});
});

test('loss of the wildcard stops inherited claims even when a single-host permission remains', async () => {
  const f = globalFixture();
  f.origins.add(SITE+'/*');
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  const page = f.sender();
  assert.equal((await f.send(STATUS,page)).ok,true);
  f.origins.delete(ALL_HTTPS);
  // A queued action must be safe even before the onRemoved repair has run.
  assert.equal((await f.send(CLAIM,page)).ok,false);
  f.chrome.permissions.onRemoved.emit({origins:[ALL_HTTPS]});
  assert.equal((await listFor(f)).defaults,null);
  assert.equal((await f.send(RENEW,page)).ok,false);
  f.origins.add(ALL_HTTPS);
  assert.equal((await f.send(CLAIM,page)).ok,false);
});

test('failed wildcard script registration cannot leave a live default', async () => {
  const f = globalFixture();
  f.chrome.scripting.registerContentScripts=async () => { throw Error('simulated registration failure'); };
  assert.equal((await f.send(DEFAULTS,pop)).ok,false);
  f.origins.add(ALL_HTTPS);
  assert.equal((await listFor(f)).defaults,null);
  assert.equal((await f.send(CLAIM)).ok,false);
});

test('a lost wildcard during foreground verification cancels an inherited claim', async () => {
  const f = globalFixture();
  f.origins.add(SITE+'/*');
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  const getWindow = f.chrome.windows.get;
  f.chrome.windows.get = async id => {
    f.origins.delete(ALL_HTTPS);
    return getWindow(id);
  };
  assert.equal((await f.send(CLAIM)).ok,false);
});

test('turning off defaults stops inherited actions even if Chrome retains permission', async () => {
  const f = globalFixture();
  assert.equal((await f.send(DEFAULTS,pop)).ok,true);
  let attempted = false;
  f.chrome.permissions.remove = async request => {
    attempted = request.origins.includes(ALL_HTTPS);
    return false;
  };
  await f.send(OFF,pop);
  assert.ok(attempted);
  assert.ok(f.origins.has(ALL_HTTPS));
  assert.equal((await listFor(f)).defaults,null);
  for (const action of [CLAIM,RENEW]) assert.equal((await f.send(action)).ok,false);
});

test('1.2.0 upgrade resets the global delay only, never an explicit 3 s or 0 s override', async () => {
  const f = globalFixture({[SITE]:{...enabled,delay:3}});
  await f.chrome.storage.local.set({defaults:{login:true,renew:false,delay:3},
    overrides:{[OTHER]:{...enabled,delay:0}}});
  restartWorker(f);
  f.chrome.runtime.onInstalled.emit({reason:'update'});
  const view = await listFor(f);
  assert.equal(view.defaults.delay,1);
  assert.equal((await f.send(STATUS,f.sender(SITE))).delay,3);
  assert.equal((await f.send(STATUS,f.sender(OTHER))).delay,0);
  assert.equal((await f.send(STATUS,f.sender(SITE+':8443'))).delay,1);
});
