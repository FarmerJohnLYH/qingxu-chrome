'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root=path.resolve(__dirname,'../extension');
const read=(file)=>fs.readFileSync(path.join(root,file),'utf8');
const manifest=JSON.parse(read('manifest.json'));
const code=['worker.js','content.js','popup.js'].map(read).join('\n');
test('only the worker accesses storage, including on legacy Chrome',()=>{
  for (const file of ['content.js','popup.js']) {
    assert.doesNotMatch(read(file),/\bstorage\s*(?:\.|\[)|\[['"]storage['"]\]/);
  }
  assert.doesNotMatch(read('worker.js'),/TRUSTED_AND_UNTRUSTED_CONTEXTS|session\.setAccessLevel/);
});
test('MV3: exact permissions and no permanent hosts, global script, or public entry point',()=>{
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions.sort(),['activeTab','scripting','storage']);
  assert.deepEqual(manifest.optional_host_permissions,['https://*/*']);
  for(const key of ['host_permissions','content_scripts','externally_connectable','web_accessible_resources','update_url']) assert.equal(manifest[key],undefined);
  assert.equal(manifest.incognito,'not_allowed');
  assert.match(manifest.content_security_policy.extension_pages,/connect-src 'none'/);
});
test('no known direct network, tracking, messaging to other apps or dynamic script APIs',()=>{
  assert.doesNotMatch(code,/\b(fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|sendBeacon|RTCPeerConnection|Image|importScripts|import|eval|Function|postMessage|sendNativeMessage|connectNative)\b/);
  assert.doesNotMatch(read('popup.css'),/@import|url\(/);
  assert.doesNotMatch(read('popup.html'),/(?:href|src)=["'](?:http|\/\/)|on(?:load|click|error)=/i);
});
test('no input value or keystroke extraction, credential or cookie access, or diagnostics logging',()=>{
  assert.doesNotMatch(code,/\.(?:value|defaultValue|key|keyCode|charCode|code|data|cookie|cookies|credentials|sync|outerHTML)\b|\b(?:FormData|URLSearchParams|localStorage|sessionStorage|indexedDB|console)\b/);
  assert.doesNotMatch(code,/getAttribute\(\s*['"]value|attr\([^,]+,\s*['"]value|\[\s*['"]value['"]\s*\]/i);
  assert.doesNotMatch(read('content.js'),/innerHTML|textContent|\.submit\s*\(|\.dispatchEvent\s*\(/);
  assert.match(read('content.js'),/:autofill:valid/);
  assert.match(read('content.js'),/prototype\.requestSubmit\.call/);
});
test('extension directory contains only release files, PNG dimensions match manifest',()=>{
  const icons=Object.values(manifest.icons);
  assert.deepEqual(fs.readdirSync(root,{recursive:true}).filter(n=>n!=='icons').sort(),
    [...icons,'manifest.json','popup.js','worker.js','content.js','popup.html','popup.css'].sort());
  for (const [size,file] of Object.entries(manifest.icons)) {
    const data=fs.readFileSync(path.join(root,file));
    assert.equal(data.readUInt32BE(16),Number(size));
    assert.equal(data.readUInt32BE(20),Number(size));
  }
});
