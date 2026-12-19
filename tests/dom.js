'use strict';
const get = id => document.getElementById(id);
const stage = get('stage');
const testOrigin = 'https://sample.invalid';
const user = '<input type="text" name="user" autocomplete="username" required data-auto value="example">';
const pass = '<input type="password" name="pass" autocomplete="current-password" required data-auto value="placeholder">';
const signin = '<button type="submit">登 录</button>';
const login = '<form method="post" action="/login" autocomplete="off">' + user + pass + signin + '</form>';
const renew = '<section role="dialog">会话即将过期<button type="button">延长会话</button></section>';
const cases = [];
function scenario(name, values = {}) { cases.push({name, ...values}); }
function change(name, original, replacement) {
  if (!login.includes(original)) throw Error(original);
  scenario(name, {html:login.replace(original, replacement)});
}
scenario('浏览器填充后仅提交一次，重复变更不重试', {expected:'login'});
scenario('动态插入登录表单', {html:'', before:c => c.later(() => {stage.innerHTML = login;}, 500), expected:'login'});
change('手填密码',pass,pass.replace(' data-auto',''));
change('手填用户名',user,user.replace(' data-auto',''));
change('密码预览尚未填入', 'value="placeholder"', 'value=""');
change('非必填字段未收到填充事件', 'required data-auto value="placeholder"', 'data-auto value="placeholder"');
scenario('非必填字段收到填充事件', {html:login.replaceAll('required',''), before:c => {
  for (const input of stage.querySelectorAll('input')) c.event(input,'input');
}, expected:'login'});
change('跨域提交', '/login', 'https://other.invalid/login');
change('降级为 HTTP', '/login', 'http://sample.invalid/login');
change('GET 提交', 'method="post"', 'method="get"');
change('按钮覆盖提交目标','type="submit"', 'type="submit" formaction="/other"');
change('新窗口提交', '<form', '<form target="_blank"');
change('跳过校验', '<form', '<form novalidate');
change('多个提交按钮', signin, signin+signin);
change('隐藏表单', '<form', '<form hidden');
change('禁用登录按钮', '<button', '<button disabled');
change('遮挡密码框',pass,pass+'<div style="position:fixed;z-index:10;inset:0;background:white"></div>');
change('验证码', signin, '<input name="captcha">'+signin);
change('一次性验证码', signin, '<input autocomplete="one-time-code">'+signin);
change('新密码表单', 'current-password', 'new-password');
change('两个密码框', pass, pass+pass);
change('改密入口', '/login', '/change-password');
change('登录报错', signin, signin+'<div role="alert">登录失败</div>');
change('非登录操作', '登 录', '确认付款');
scenario('后台标签页', {focus:false});
scenario('已暂停的站点', {policy:{paused:true}});
scenario('未授权的站点', {policy:{ok:false}});
scenario('关闭自动登录', {policy:{login:false}});
scenario('跨标签页冷却中', {deny:true, claim:'login'});
scenario('等待中改变表单目标', {before:c => c.later(() => {stage.querySelector('form').action='https://other.invalid/';}, 300)});
scenario('申请提交后发生跳转目标变更', {claim:'login', onClaim:() => {stage.querySelector('form').action='https://other.invalid/';}});
scenario('用户点击退出后不再提交', {html:login+'<button id="leave" type="button">退出登录</button>',
  before:c => c.event(get('leave'),'click'), logout:1});
scenario('识别会话提醒，只确认一次', {html:renew,use:true,expected:'renew'});
scenario('英文会话提醒', {html:renew.replace('会话即将过期','Session will expire soon').replace('延长会话','Stay signed in'),use:true,expected:'renew'});
scenario('没有近期用户活动', {html:renew});
scenario('关闭会话续期', {html:renew,use:true,policy:{renew:false}});
scenario('无明确续期语义的确认按钮', {html:renew.replace('延长会话','确认'),use:true});
scenario('无超时提醒的弹窗', {html:renew.replace('会话即将过期','设置'),use:true});
scenario('弹窗包含输入框', {html:renew.replace('</section>','<input></section>'),use:true});
scenario('有多个续期按钮', {html:renew.replace('</section>','<button>保持登录</button></section>'),use:true});
scenario('普通页面按钮', {html:renew.replace('role="dialog"', ''),use:true});
scenario('续期申请被拒绝', {html:renew,use:true,deny:true,claim:'renew'});
scenario('用户正在操作窗口', {html:renew,use:true,before:c => c.event(stage.querySelector('section'),'pointerdown')});

scenario('用户手动提交后不再代为提交', {before:c=>c.event(stage.querySelector('form'),'submit'), expected:'login',claim:''});
scenario('自动登录关闭，保活仍生效', {html:renew,use:true,policy:{login:false},expected:'renew'});
scenario('保活关闭，自动登录仍生效', {policy:{renew:false},expected:'login'});
scenario('主动退出路径', {path:'/logout',logout:1});
scenario('无密码框时不执行登录', {html:login.replace(pass,'')});
scenario('含表单的弹窗不做自动续期', {html:'<form>'+renew+'</form>',use:true});
scenario('续期前焦点移走', {html:renew,use:true,before:c=>c.later(()=>c.blur(), 500)});
scenario('登录前焦点移走', {before:c=>c.later(()=>c.blur(), 450)});
scenario('同一按钮二次出现需新活动', {html:renew,use:true,before:c=>{
  const dialog=stage.querySelector('section');
  c.later(()=>{dialog.hidden=true;},1400);
  c.later(()=>{dialog.hidden=false;},2000);
},expected:'renew'});
scenario('复用会话提示且有新活动可再次续期', {html:renew,use:true,before:c=>{
  const dialog=stage.querySelector('section');
  c.later(()=>{dialog.hidden=true;},1400);
  c.later(()=>{dialog.hidden=false;c.event(document.body,'pointerdown');},2200);
},expected:'renew,renew'});

// Real form controls and hit tests. data-auto stands only for the browser's CSS state.
function positive(name, from, to) {
  if (!login.includes(from)) throw Error(from);
  scenario(name, {html:login.replace(from,to),expected:'login'});
}
positive('英文登录按钮含图标与空白','登 录','<span aria-hidden="true"></span> Sign In ');
positive('繁体按钮文案','登 录','登錄');
positive('原生 input 提交控件',signin,'<input type="submit" value="登录">');
positive('无显式类型的提交按钮',signin,'<button>安全登录</button>');
positive('显式同源绝对地址','action="/login"','action="https://sample.invalid:443/session"');
positive('未指定 action 的同页 POST','action="/login"','');
positive('保留网站原有隐藏控件和记住登录选择',signin,
  '<input type="hidden" name="return" value="home"><input type="checkbox" checked name="remember">'+signin);
positive('合法的邮箱用户名',user,'<input type="email" name="login" required data-auto value="dummy@example.invalid">');
positive('手机号码型用户名',user,'<input type="tel" name="login" required data-auto value="123456">');
positive('账号框省略默认 text 类型','type="text"','');
positive('错误消息占位为空不阻断登录',signin,signin+'<span role="alert"></span>');
change('浏览器报告邮箱格式无效','type="text"','type="email"');
change('账号尚未填入','value="example"','value=""');
change('表单有未勾选的必选项',signin,'<input type="checkbox" required>'+signin);
change('未指定提交方法默认 GET','method="post"','');
change('不同 HTTPS 端口','/login','https://sample.invalid:9443/login');
change('协议相对地址指向另一个主机','/login','//id.example.invalid/login');
change('目标为另一个子域','/login','https://auth.sample.invalid/login');
change('目标是退出接口','/login','/session/end/logout');
change('按钮覆盖提交方法','type="submit"','type="submit" formmethod="get"');
change('按钮跳过浏览器验证','type="submit"','type="submit" formnovalidate');
change('按钮打开命名窗口','type="submit"','type="submit" formtarget="anotherWindow"');
change('按钮修改编码方式','type="submit"','type="submit" formenctype="text/plain"');
change('非标准表单编码','method="post"','method="post" enctype="text/plain"');
change('仅有自定义点击按钮','type="submit"','type="button"');
scenario('外部关联的提交控件', {
  html:login.replace('<form','<form id="external"').replace(signin,'')+'<button form="external" type="submit">登录</button>'
});
change('账号控件只读','name="user"','name="user" readonly');
change('密码控件禁用','name="pass"','name="pass" disabled');
change('密码框不可见','name="pass"','name="pass" style="visibility:hidden"');
change('账号框移出视口','name="user"','name="user" style="position:fixed;left:-9999px"');
change('祖先节点透明','<form','<form style="opacity:0"');
change('登录按钮标记为不可交互','<button','<button aria-disabled="true"');
change('表单位于惰性区域','<form','<form inert');
change('带分区前缀的新密码字段','current-password','section-test new-password');
change('二次认证另设输入区',signin,signin+'<input name="verificationCode">');
change('站点提供独立验证码组件',signin,'<div class="captcha-widget"></div>'+signin);
change('密码处于站点错误状态','name="pass"','name="pass" aria-invalid="true"');
change('附带修改资料文本区',signin,'<textarea></textarea>'+signin);
change('同一表单存在两个账号输入框', user, user+user);
scenario('同页多个登录表单', {html:login+login});
scenario('注册路径', {path:'/account/register'});
scenario('失败后跳转回登录页', {path:'/login?error=1'});
scenario('验证流程片段', {path:'/account#/mfa'});
scenario('驼峰命名的修改密码路径', {path:'/account/changePassword'});
scenario('驼峰命名的重置密码路径', {path:'/account/resetPassword'});
scenario('登出片段暂停', {path:'/account#/sign-out',logout:1});
scenario('点击仅带无障碍标签的退出按钮', {
  html:login+'<button type="button" aria-label="Sign Out" id="exit-icon"></button>',
  before:c=>c.event(get('exit-icon'),'pointerdown'),logout:1
});
scenario('后台切回前台后重新评估', {
  focus:false,before:c=>c.later(c.refocus,500),expected:'login'
});
scenario('一开始禁用，网站解锁后才提交', {
  html:login.replace('<button','<button disabled'),
  before:c=>c.later(()=>{stage.querySelector('button').disabled=false;},500),expected:'login'
});
scenario('填写标志分批出现，等待两个控件就绪', {
  html:login.replaceAll(' data-auto',''),
  before:c=>stage.querySelectorAll('input').forEach((el,i)=>c.later(()=>{el.dataset.auto='';},400+i*600)),
  expected:'login'
});
scenario('手动修改后又出现填充标志，仍需手动提交', {
  before:c=>c.later(()=>{
    const el=stage.querySelector('input[type="password"]');
    el.removeAttribute('data-auto');c.event(el,'input');el.dataset.auto='';
  },300)
});
scenario('非必填项的程序合成事件不能证明填充', {
  html:login.replaceAll('required',''),
  before:()=>stage.querySelectorAll('input').forEach(el=>el.dispatchEvent(new Event('change',{bubbles:true})))
});
scenario('等待时用户点击登录，取消代提交', {
  before:c=>c.later(()=>c.event(stage.querySelector('button'),'pointerdown'),320)
});
scenario('候选表单被移除', {before:c=>c.later(()=>stage.replaceChildren(),300)});
scenario('申请时出现验证码', {claim:'login',onClaim:()=>stage.insertAdjacentHTML('beforeend','<input autocomplete="one-time-code">')});
scenario('领取许可时提交按钮被禁用', {claim:'login',onClaim:()=>{stage.querySelector('button').disabled=true;}});
scenario('提交后站点重建登录组件不重试', {
  before:c=>c.later(()=>{stage.innerHTML=login;},1700), expected:'login'
});
scenario('开关在等待时被关闭', {before:c=>c.later(c.stop,350)});
scenario('后台通信中断不提交', {unavailable:'claim',claim:'login'});
scenario('无法读取站点配置不操作', {unavailable:'status'});

function reminder(name, values={}) {
  scenario(name, {html:renew,use:true,...values});
}
reminder('无障碍警告对话框续期', {html:renew.replace('role="dialog"','role="alertdialog"'),expected:'renew'});
reminder('明确英文超时与继续会话', {
  html:renew.replace('会话即将过期','Your session will time out in 10 seconds').replace('延长会话','Extend session'),
  expected:'renew'
});
reminder('隐藏续期弹窗', {html:renew.replace('<section','<section hidden')});
reminder('禁用续期按钮', {html:renew.replace('<button','<button disabled')});
reminder('续期按钮被遮挡', {html:renew+'<div style="position:fixed;z-index:9;inset:0;background:white"></div>'});
reminder('两个弹窗同时出现', {html:renew+renew});
reminder('续期提示包含可编辑区', {html:renew.replace('<button','<div contenteditable="true"></div><button')});
reminder('续期提示包含跳转链接', {html:renew.replace('<button','<a href="#details">更多</a><button')});
reminder('续期时登录表单已出现', {html:renew+login,policy:{login:false}});
reminder('提示已过期并要求重新登录，不再尝试续期', {
  html:renew.replace('会话即将过期','会话已过期，请重新登录')
});
reminder('没有真实活动，仅页面合成点击', {
  use:false,before:()=>document.body.dispatchEvent(new Event('pointerdown',{bubbles:true}))
});
reminder('对话框内键盘操作优先', {before:c=>c.later(()=>c.event(stage.querySelector('button'),'keydown'),400)});
reminder('后台用户活动不触发续期', {focus:false,before:c=>c.later(c.refocus,400)});
reminder('弹窗在最近活动有效期内出现', {
  html:'',before:c=>c.later(()=>{stage.innerHTML=renew;},298000),expected:'renew'
});
reminder('最近操作已超过五分钟', {html:'',before:c=>c.later(()=>{stage.innerHTML=renew;},301000)});
reminder('候选等待期间跨过五分钟时限', {html:'',before:c=>c.later(()=>{stage.innerHTML=renew;},299300)});
reminder('即将确认时弹窗关闭', {before:c=>c.later(()=>stage.replaceChildren(),550)});
reminder('领到许可时按钮含义已变', {claim:'renew',onClaim:()=>{stage.querySelector('button').textContent='退出';}});
reminder('本次确认后新弹窗仍需新的活动', {before:c=>c.later(()=>{stage.innerHTML=renew;},2000),expected:'renew'});
reminder('等待时移除站点授权', {before:c=>c.later(c.stop,350)});
reminder('续期后台失联不触碰按钮', {claim:'renew',unavailable:'claim'});

// A stale dialog may keep its renewal button after the session has ended.
// Only the text changes between each warning and its expired counterpart.
function notice(name, text, label, expected='') {
  reminder(name, {html:renew.replace('会话即将过期',text).replace('延长会话',label),expected});
}
notice('会话已过期，无重新登录字样','会话已过期','延长会话');
notice('登录状态已经失效','登录状态已经失效','保持登录');
notice('会话超时，无倒计时','会话超时','继续会话');
notice('会话即将超时','会话即将超时','继续会话','renew');
notice('登录状态倒计时到期','登录状态将在 30 秒后到期','保持登录','renew');
notice('繁体工作階段已經逾時','工作階段已經逾時','延長工作階段');
notice('繁体工作階段即將逾時','工作階段即將逾時','延長工作階段','renew');
notice('英文 has expired','Your session has expired.','Renew session');
notice('英文 expired 大写标题','SESSION EXPIRED','Stay logged in');
notice('英文 expiring 倒计时','Your session is expiring in 30 seconds.','Renew session','renew');
notice('英文 about to expire','Your session is about to expire.','Stay logged in','renew');
notice('英文 timeout 无倒计时','Session timeout','Extend session');
notice('英文 timeout 有明确倒计时','Session timeout in 30 seconds','Extend session','renew');
notice('英文过去式 timed out','Your session has timed out.','Extend session');
reminder('确认前同一弹窗由即将过期变为已过期', {
  before:c=>c.later(()=>{stage.querySelector('section').firstChild.data='会话已过期';},450)
});

// A password-management route may reuse an otherwise valid sign-in form.
scenario('改密页面下划线及文件扩展名', {path:'/account/CHANGE_PASSWORD.aspx'});
scenario('单页应用改密片段', {path:'/portal#/password-change'});
scenario('重置流程由查询参数决定', {path:'/account?mode=reset_pwd'});
scenario('密码找回页面反向命名', {path:'/auth/passwordRecovery'});
scenario('分段改密路径', {path:'/users/password/edit'});
scenario('简体中文修改密码页面', {path:'/账户/修改密码'});
scenario('繁体中文重設密碼页面', {path:'/帳號/重設密碼'});
change('登录页提交目标是缩写改密接口','/login','/account/updatePasswd');
change('登录页提交目标是重置接口','/login','/password/reset');
scenario('正常登录参数含相似词不误拦截', {path:'/login?theme=preset',expected:'login'});

function clock() {
  let now = 0, seq = 0;
  const pending = new Map();
  function add(fn, delay, repeat = false) {
    pending.set(++seq, {fn, at:now+delay, delay, repeat});
    return seq;
  }
  function cancel(id) { pending.delete(id); }
  async function drain() {
    for (let i=0; i<200; i++) {
      // Let async config, DOM mutations and claim replies settle before the next timer.
      for (let j=0; j<12; j++) await Promise.resolve();
      const pair = Array.from(pending).sort((a,b)=>a[1].at-b[1].at)[0];
      if (!pair || pair[1].at > 320000) return;
      const [id, task] = pair;
      now = task.at;
      if (task.repeat) task.at += task.delay;
      else cancel(id);
      task.fn();
    }
    throw Error('重复调度未停止');
  }
  return {drain,setTimeout:add,setInterval:(fn,delay)=>add(fn,delay,true),
    clearTimeout:cancel,clearInterval:cancel,performance:{now:()=>now}};
}
let events = [];
window.addEventListener('submit', event => {event.preventDefault();events.push('login');},true);
stage.addEventListener('click', event => {
  if (event.target.closest('section button')) events.push('renew');
},true);
async function execute(t) {
  stage.innerHTML = t.html ?? login;
  const timer = clock(), trusted = new WeakSet(), listeners = new Set(), claims = [];
  let logout = 0, reads = 0, focused = t.focus !== false;
  const chrome = {runtime:{id:'mock', onMessage:{
    addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn)
  },async sendMessage(msg) {
    if (msg.op===t.unavailable) {
      if (msg.op==='claim') claims.push(msg.kind);
      throw Error('模拟后台不可用');
    }
    if (msg.op==='status') return {ok:true, login:true, renew:true, paused:false, ...t.policy};
    if (msg.op==='claim') {claims.push(msg.kind);t.onClaim?.();return {ok:!t.deny};}
    if (msg.op==='logout') {logout++;return {ok:true};}
    throw Error('未知扩展消息');
  }}};
  const initial = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  Object.defineProperty(HTMLInputElement.prototype,'value',{...initial,get(){reads++;throw Error('禁止读取输入值');}});
  events = [];
  function event(el,type) {
    const ev = new Event(type,{bubbles:true});
    trusted.add(ev);
    el.dispatchEvent(ev);
  }
  try {
    window.runFixture({...timer,chrome,location:new URL(testOrigin+(t.path||'/login')),trusted,focused:()=>focused});
    for(let i=0;i<10;i++) await Promise.resolve();
    if(t.use) event(document.body,'pointerdown');
    t.before?.({event,later:timer.setTimeout,blur:()=>{focused=false;},
      refocus:()=>{focused=true;event(window,'focus');},
      stop:()=>{for(const fn of listeners)fn({op:'stop'},{id:'mock'});}
    });
    await timer.drain();
    if (!t.deny) {
      stage.append(document.createElement('span'));
      await timer.drain();
    }
    if (reads || events.join(',') !== (t.expected || '') || claims.join(',') !== (t.claim ?? t.expected ?? '')
        || logout !== (t.logout || 0))
      throw Error('触发 ['+events+']，申请 ['+claims+']，退出 '+logout+' 次，读取 '+reads+' 次');
  } finally {
    Object.defineProperty(HTMLInputElement.prototype,'value',initial);
    for(const receive of listeners) receive({op:'stop'},{id:'mock'});
    stage.replaceChildren();
  }
}
get('run').onclick = async () => {
  get('run').disabled=true;
  get('summary').textContent='正在检查…';
  get('results').replaceChildren();
  let passed = 0;
  for (const t of cases) {
    const row = document.createElement('li');
    try {await execute(t);row.textContent='通过 · '+t.name;passed++;}
    catch(err) {row.className='bad';row.textContent='失败 · '+t.name+' · '+err.message;}
    get('results').append(row);
  }
  get('summary').textContent='完成 '+passed+' / '+cases.length+'，失败 '+(cases.length-passed);
  get('run').disabled=false;
};
