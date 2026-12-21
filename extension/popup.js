(() => {
'use strict';
const $ = id => document.getElementById(id);
let origin, tabId, rows = [], busy = false, ready = false, current = 'current';
function error(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}
function page(id) {
  error();
  current = id;
  for (const name of ['current','manage','privacy']) $(name).hidden = id !== name;
  $('home').hidden = id === 'current';
  $('sites').hidden = id !== 'current';
  $('version').hidden = id !== 'privacy';
  $('about').hidden = id === 'privacy';
  if (id === 'manage') drawList();
  window.scrollTo(0,0);
}
const matching = () => rows.find(site => site.origin === origin);
const controls = ['login','renew'];
const delayInput = $('delay');
let pendingDelay;
function siteDelay(site) {
  const seconds = site?.delay;
  return Number.isInteger(seconds) && seconds >= 0 && seconds <= 10 ? seconds : 3;
}
function showDelay(seconds) {
  $('delayAmount').textContent = seconds + ' 秒';
  delayInput.setAttribute('aria-valuetext', seconds === 0 ? '0 秒，通过安全检查后立即提交' : seconds + ' 秒');
}
function draw() {
  const cfg = matching();
  const host = origin ? new URL(origin).host : '当前页面不可用';
  $('host').textContent = host;
  $('host').classList.toggle('long',host.length > 24);
  $('state').textContent = !origin ? '未授权' : cfg?.paused ? '自动操作已暂停' : cfg ? '本站已启用' : '本站未启用';
  $('state').dataset.mode = cfg?.paused ? 'paused' : cfg ? 'on' : 'off';
  $('hint').textContent = !origin ? '请在可信的 HTTPS 网站上打开轻续' :
    cfg?.paused ? '检测到退出登录，本次浏览器会话内暂停' :
    cfg ? '仅限此网站及当前端口' : '打开下方开关，单独授权此网站';
  $('resume').hidden = !cfg?.paused;
  for (const name of controls) {
    $(name).setAttribute('aria-checked',String(!!cfg?.[name]));
    $(name).disabled = !origin || busy;
  }
  $('delayRow').hidden = delayInput.disabled = !cfg?.login;
  if (!delayInput.matches(':active')) {
    delayInput.valueAsNumber = pendingDelay ?? siteDelay(cfg);
    showDelay(delayInput.valueAsNumber);
  }
  $('note').textContent = cfg ? '只在前台运行。关闭两个开关即可移除本站。' :
    '网站会照常处理登录和续期。请只授权可信网站。';
  if (current === 'manage') drawList();
}
function el(tag, cls, label) {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (label) x.textContent = label;
  return x;
}
function drawList() {
  if (!ready) {
    $('total').textContent = '暂时无法读取网站设置。';
    $('list').replaceChildren();
    return;
  }
  $('total').textContent = rows.length ? '已启用 ' + rows.length + ' 个网站。移除后，本站设置会一并删除。'
    : '还没有启用的网站。回到网页，打开需要的开关即可。';
  $('list').replaceChildren();
  for (const record of rows) {
    const item = el('div','item');
    const host = new URL(record.origin).host;
    const icon = el('span','dot blue');
    icon.innerHTML = '<svg aria-hidden="true"><use href="#globe"/></svg>';
    const names = el('span','copy');
    const details = [record.login && '自动登录',record.login && '延迟 ' + siteDelay(record) + ' 秒',
      record.renew && '会话保活'].filter(Boolean).join(' · ');
    names.append(el('strong','',host),el('small','',record.paused ? '本次会话已暂停' : details));
    const remove = el('button','link','移除');
    remove.setAttribute('aria-label','移除 ' + host);
    remove.onclick = () => apply({op:'remove',origin:record.origin});
    item.append(icon,names,remove);
    $('list').append(item);
  }
}
function bounded(task, ms) {
  let timer;
  return Promise.race([task, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error()), ms);
  })]).finally(() => clearTimeout(timer));
}
// Only retry reads. A delayed response cannot update the UI after a timeout.
async function read(run) {
  try { return await bounded(run(), 1200); }
  catch { return bounded(run(), 1500); }
}
const protectionHint = 'Chrome 未能保护本机设置，自动操作已停止。请重试或重新加载扩展。';
async function request(msg) {
  const reply = await chrome.runtime.sendMessage(msg);
  if (reply?.reason === 'storage-protection') throw Error('storage-protection');
  return reply;
}
async function loadSites() {
  const reply = await request({op:'list'});
  if (!reply?.ok || !Array.isArray(reply.rows)) throw Error();
  return reply.rows;
}
function unavailable(reason) {
  ready = false;
  pendingDelay = undefined;
  $('state').dataset.mode = 'error';
  $('state').textContent = '检查未完成';
  $('hint').textContent = reason;
  $('retry').hidden = false;
  $('resume').hidden = true;
  $('delayRow').hidden = delayInput.disabled = true;
  for (const name of controls) $(name).disabled = true;
  if (current !== 'current') page('current');
}
async function reload() {
  const reply = await read(loadSites);
  rows = reply;
  ready = true;
  draw();
}
async function apply(msg, permission) {
  if (busy || !ready) return;
  busy = true; error();
  draw();
  try {
    if (permission && !await chrome.permissions.request({origins:[permission]})) {
      error('未获得本站权限，设置没有改变。'); return;
    }
    if (!(await bounded(request(msg), 4000))?.ok) throw Error();
    await reload();
  } catch (err) {
    unavailable(err?.message === 'storage-protection' ? protectionHint : '无法确认是否已保存，请重新检查网站设置。');
  }
  finally {
    busy = false;
    if (ready) draw();
    // Fast arrow-key repeats may arrive while a previous change is saving.
    const next = pendingDelay;
    pendingDelay = undefined;
    if (next !== undefined && matching()?.login && next !== siteDelay(matching())) {
      updateSettings({delay: next});
    }
  }
}
function updateSettings(changes) {
  if (!origin) return;
  const cfg = matching();
  const grant = !cfg ? 'https://' + new URL(origin).hostname + '/*' : null;
  void apply({op:'set', origin, tabId, login:!!cfg?.login, renew:!!cfg?.renew,
    delay:siteDelay(cfg), ...changes}, grant);
}
for (const name of controls) {
  $(name).onclick = () => updateSettings({[name]: !matching()?.[name]});
}
delayInput.oninput = () => showDelay(delayInput.valueAsNumber);
delayInput.onchange = () => {
  if (!matching()?.login) return;
  const seconds = delayInput.valueAsNumber;
  if (busy) pendingDelay = seconds;
  else if (seconds !== siteDelay(matching())) updateSettings({delay: seconds});
};
$('about').onclick = () => page('privacy');
$('sites').onclick = () => page('manage');
$('home').onclick = () => page('current');
$('resume').onclick = () => apply({op:'resume',origin});
async function start() {
  if (busy) return;
  busy = true;
  error();
  ready = false;
  origin = tabId = undefined;
  $('retry').hidden = true;
  $('sites').disabled = true;
  $('state').textContent = '正在检查';
  delete $('state').dataset.mode;
  $('host').textContent = '当前网站';
  $('hint').textContent = '正在识别当前标签页';
  try {
    const [t] = await read(() => chrome.tabs.query({active:true,currentWindow:true}));
    if (!t || t.pendingUrl) throw Error();
    if (t.url && !t.incognito && Number.isInteger(t.id)) {
      const u = new URL(t.url);
      if (u.protocol === 'https:' && !u.username && !u.password && !u.hostname.includes('*') &&
          !['chromewebstore.google.com','chrome.google.com'].includes(u.hostname)) {
        origin = u.origin;
        tabId = t.id;
        $('host').textContent = u.host;
        $('host').classList.toggle('long', u.host.length > 24);
      }
    }
    $('hint').textContent = '正在读取本机设置';
    await reload();
  } catch (err) {
    unavailable(err?.message === 'storage-protection' ? protectionHint :
      origin ? '后台未能读取设置，请重试或在扩展程序中重新加载轻续。' : '标签页没有就绪，请等网页加载后重试。');
  } finally {
    busy = false;
    $('sites').disabled = false;
    if (ready) draw();
  }
}
$('retry').onclick = () => void start();
$('reopen').hidden = true;
void start();
})();
