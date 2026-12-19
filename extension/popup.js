'use strict';
const $ = id => document.getElementById(id);
let origin, tabId, rows = [], busy = false, current = 'current';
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
  $('total').textContent = rows.length ? '已启用 ' + rows.length + ' 个网站。移除后，本站设置会一并删除。'
    : '还没有启用的网站。回到网页，打开需要的开关即可。';
  $('list').replaceChildren();
  for (const record of rows) {
    const item = el('div','item');
    const host = new URL(record.origin).host;
    const icon = el('span','dot blue');
    icon.innerHTML = '<svg aria-hidden="true"><use href="#globe"/></svg>';
    const names = el('span','copy');
    const details = [record.login && '自动登录',record.renew && '会话保活'].filter(Boolean).join(' · ');
    names.append(el('strong','',host),el('small','',record.paused ? '本次会话已暂停' : details));
    const remove = el('button','link','移除');
    remove.setAttribute('aria-label','移除 ' + host);
    remove.onclick = () => apply({op:'remove',origin:record.origin});
    item.append(icon,names,remove);
    $('list').append(item);
  }
}
async function reload() {
  const reply = await chrome.runtime.sendMessage({op:'list'});
  if (!reply?.ok) throw Error();
  rows = reply.rows;
  draw();
}
async function apply(msg, permission) {
  if (busy) return;
  busy = true; error();
  try {
    if (permission && !await chrome.permissions.request({origins:[permission]})) {
      error('未获得本站权限，设置没有改变。'); return;
    }
    if (!(await chrome.runtime.sendMessage(msg))?.ok) throw Error();
    await reload();
  } catch { error('设置没有生效。请检查网站权限并重新打开轻续。'); }
  finally { busy = false; draw(); }
}
for (const name of controls) {
  $(name).onclick = () => {
    if (!origin || busy) return;
    const cfg = matching();
    const update = {op:'set', origin, tabId, login:!!cfg?.login, renew:!!cfg?.renew};
    update[name] = !update[name];
    const grant = !cfg ? 'https://' + new URL(origin).hostname + '/*' : null;
    void apply(update,grant);
  };
}
$('about').onclick = () => page('privacy');
$('sites').onclick = () => page('manage');
$('home').onclick = () => page('current');
$('resume').onclick = () => apply({op:'resume',origin});
async function start() {
  try {
    const [t] = await chrome.tabs.query({active:true,currentWindow:true});
    if (t?.url && !t.incognito) {
      const u = new URL(t.url);
      if (u.protocol === 'https:' && !u.username && !u.password && !u.hostname.includes('*') &&
          !['chromewebstore.google.com','chrome.google.com'].includes(u.hostname)) {
        origin = u.origin;
        tabId = t.id;
      }
    }
    await reload();
  } catch { error('无法获取当前网站，请重新打开轻续。'); }
}
void start();
