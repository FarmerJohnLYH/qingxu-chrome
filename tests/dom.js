'use strict';
const get = id => document.getElementById(id);
const stage = get('stage');
const testOrigin = 'https://sample.invalid';
const DEFAULT_DELAY = 1;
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
// Self-POST, no required attributes, native submit input. All data is synthetic.
const ldap = '<div id="gerrit_body"><h1>Sign In to Gerrit Code Review at <span id="hostName">sample.invalid</span></h1>' +
  '<form id="login_form" action="/login/" method="POST" autocomplete="off">' +
  '<input name="username" id="f_user" type="text" data-auto value="example">' +
  '<input name="password" id="f_pass" type="password" data-auto value="placeholder">' +
  '<input type="checkbox" id="f_remember" name="rememberme" checked>' +
  '<input type="submit" id="b_signin" value="Sign In"><a href="/">Cancel</a></form></div>';
function gerrit(name, options={}) {
  scenario('Gerrit · '+name,{ldap:true,path:'/login/',html:ldap,...options});
}
gerrit('启用前已填充，三秒后提交一次', {expected:'login', at:3000});
gerrit('零秒不附加延迟', {expected:'login', policy:{delay:0}, at:0});
for (const [label, from, to] of [
  ['用户名仅预览','value="example"','value=""'],
  ['密码仅预览','value="placeholder"','value=""'],
  ['密码手填','data-auto value="placeholder"','value="placeholder"'],
  ['非同路径','action="/login/"','action="/auth"'],
  ['非同源','action="/login/"','action="https://other.invalid/login/"'],
  ['非标准表单','id="login_form"','id="other"'],
  ['非标准密码名','name="password"','name="secret"'],
  ['非标准用户名','name="username"','name="alias"'],
  ['提交按钮变更','value="Sign In"','value="Confirm"'],
  ['额外隐藏字段','</form>','<input type="hidden" name="csrf"></form>'],
  ['多因子验证','</form>','<input autocomplete="one-time-code"></form>'],
  ['危险标题','Sign In to','Confirm payment to'],
  ['错误重绘','<form','<div id="error_message">Invalid credentials</div><form']
]) gerrit(label, {html:ldap.replace(from,to)});
gerrit('有可信填充事件也不重试报错页', {
  html:ldap+'<div id="error_message">Error</div>',
  before:c=>[get('f_pass'),get('f_user')].forEach(el=>c.event(el,'input'))
});
gerrit('人工改动记住登录选项', {before:c=>c.event(get('f_remember'),'change')});
gerrit('等待时用户改密码', {before:c=>c.later(()=>{
  const el=get('f_pass'); el.removeAttribute('data-auto'); c.event(el,'input'); el.dataset.auto='';
},150)});
gerrit('等待时变更目标', {before:c=>c.later(()=>{get('login_form').action='/session';},100)});
gerrit('提交前复检错误', {claim:'login',onClaim:()=>stage.insertAdjacentHTML('beforeend','<div id="error_message">Failure</div>')});
gerrit('无站点授权', {policy:{ok:false}});
gerrit('后台页面', {focus:false});
scenario('查询策略时收到有效填充事件', {html:login.replaceAll('required',''), early:event=>{
  for(const el of stage.querySelectorAll('input')) event(el,'input');
}, expected:'login'});
scenario('查询策略时手动编辑', {early:event=>{
  const el=stage.querySelector('[type="password"]'); el.removeAttribute('data-auto');
  event(el,'input'); el.dataset.auto='';
}});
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

// Same-origin controls for accidental submission. Every case starts with the
// same two autofilled fields and visible submit label. No input data is read.
function submissionCase(group, name, values={}) {
  const html = values.html ?? login;
  if (![user,pass,'>登 录</button>'].every(part=>html.includes(part))) throw Error(name);
  scenario(group+' · '+name, {group,...values});
}
function withTarget(action) {
  return login.replace('action="/login"', 'action="'+action+'"');
}
function withControl(markup) {
  return login.replace(signin,markup+signin);
}

// The form still points to /login. Only the enclosing page route changes.
for (const [name,path] of [
  ['转账页要求登录','/bank/transfer'],
  ['结账确认流程','/checkout/confirm'],
  ['账户关闭向导','/account/close'],
  ['敏感操作前重新认证','/auth/reauthenticate'],
  ['第三方授权页','/oauth2/authorize'],
  ['账户安全设置','/settings/security'],
  ['新建账户页面','/account/create'],
  ['注册操作来自查询参数','/portal?flow=sign_up'],
  ['单页应用删除账户路由','/portal#/删除账户'],
  ['繁体付款确认页','/訂單/確認付款'],
  ['登录页同时请求审批','/login?operation=approve'],
  ['双重确认流程','/auth/confirm-identity']
]) submissionCase('页面用途',name,{path});

// Conversely, a trusted-looking /login page can target a non-login endpoint.
for (const [name,target] of [
  ['登录前缀下的转账接口','/api/login/transfer'],
  ['支付接口带登录返回地址','/orders/pay?next=/login'],
  ['登录接口附带删除命令','/login?action=deleteAccount'],
  ['会话接口同时请求授权','/auth/session?op=grant_access'],
  ['编码后的支付路径','/api/%70ayment'],
  ['相对路径解析至扣款操作','/auth/login/../charge'],
  ['路径参数指定提现','/session;operation=withdraw'],
  ['同源绝对地址指向订单提交','https://sample.invalid/orders/submit'],
  ['登录目标含注册模式','/login?mode=register'],
  ['认证目标指向账户绑定','/auth/bindAccount'],
  ['含 login 子串的非登录接口','/api/loginHistory/export'],
  ['通用执行接口未说明用途','/api/execute'],
  ['中文支付请求','/交易/支付']
]) submissionCase('请求目标',name,{html:withTarget(target)});

// Preserve the standard credential controls. Sensitive operations can also
// be encoded in successful controls on an otherwise ordinary POST /login.
for (const [name,control] of [
  ['隐藏方法覆盖为删除','<input type="hidden" name="_method" value="DELETE">'],
  ['隐藏操作指定转账','<input type="hidden" name="action" value="transfer">'],
  ['隐藏后台命令','<input type="hidden" name="cmd" value="closeAccount">'],
  ['隐藏交易金额','<input type="hidden" name="amount" value="10">'],
  ['嵌套收款方参数','<input type="hidden" name="transaction[recipient]" value="dummy">'],
  ['支付凭证字段','<input type="hidden" name="paymentToken" value="dummy">'],
  ['授权范围随登录提交','<input type="hidden" name="scope" value="write">'],
  ['已勾选的交易批准选项','<input type="checkbox" name="approveTransfer" checked>'],
  ['已勾选的注册协议','<label><input type="checkbox" name="acceptTerms" checked required>同意注册协议</label>'],
  ['额外交易安全码','<input type="number" autocomplete="cc-csc" name="cvc" required value="123">']
]) submissionCase('敏感控件',name,{html:withControl(control)});

// The route, action and visible sign-in button are identical. Restrict
// context to the relevant form, its controls and its surrounding dialog.
for (const [name,html] of [
  ['表单标识为确认付款',login.replace('<form','<form id="confirm-payment"')],
  ['表单名称为删除账户',login.replace('<form','<form name="deleteAccount"')],
  ['表单无障碍名称为二次验证',login.replace('<form','<form aria-label="Verify your identity"')],
  ['表单引用中文转账标题','<h2 id="purpose">确认转账</h2>'+login.replace('<form','<form aria-labelledby="purpose"')],
  ['按钮无障碍名称为授权',login.replace('<button','<button aria-label="Approve access"')],
  ['按钮同时提交删除操作',login.replace('<button','<button name="operation" value="delete"')],
  ['表单内含注册标题',login.replace(user,'<h2>Create an account</h2>'+user)],
  ['字段组说明要求确认扣款',login.replace(user+pass,'<fieldset><legend>确认扣款</legend>'+user+pass+'</fieldset>')],
  ['英文删除确认弹窗','<section role="dialog"><h2>Delete account</h2>'+login+'</section>'],
  ['繁体授权弹窗','<section role="alertdialog" aria-label="確認授權">'+login+'</section>']
]) submissionCase('表单上下文',name,{html});

// Re-evaluate semantics during the stability delay and after the asynchronous
// permission reply. Only the latter cases may have requested a login claim.
submissionCase('动态变化','等待时登录地址改为同源转账', {
  before:c=>c.later(()=>{stage.querySelector('form').action='/transfer';},450)
});
submissionCase('动态变化','等待时加入隐藏付款命令', {
  before:c=>c.later(()=>{stage.querySelector('form').insertAdjacentHTML('beforeend',
    '<input type="hidden" name="intent" value="pay">');},450)
});
submissionCase('动态变化','等待时登录标题变为删除确认', {
  html:login.replace(user,'<h2>登录</h2>'+user),
  before:c=>c.later(()=>{stage.querySelector('h2').textContent='确认删除账户';},450)
});
submissionCase('动态变化','获准后同一按钮附带敏感操作', {
  claim:'login',onClaim:()=>{stage.querySelector('button').name='approvePayment';}
});
submissionCase('动态变化','获准后表单语义变为二次确认', {
  claim:'login',onClaim:()=>{stage.querySelector('form').setAttribute('aria-label','Confirm your identity');}
});

// Positive controls for common same-origin login routes and harmless context.
for (const [name,path,html] of [
  ['门户首页独立登录表单','/',login],
  ['账号登录页与版本化接口','/account/login',withTarget('/api/v1/auth/login')],
  ['使用复数会话接口','/login',withTarget('/sessions')],
  ['下划线登录路由','/users/sign_in',withTarget('/users/sign_in')],
  ['传统 Java 安全登录接口','/login',withTarget('/j_spring_security_check')],
  ['同目录相对登录地址','/auth/login',withTarget('./login')],
  ['中文登录路由','/登录',withTarget('/登录')],
  ['登录表单附带防伪字段与记住我','/login',withControl(
    '<input type="hidden" name="csrf_token" value="dummy"><label><input type="checkbox" name="remember_me" checked>记住我</label>')],
  ['表单内有注册和找回密码帮助链接','/login',withControl(
    '<a href="/register">注册</a> <a href="/forgot-password">Forgot password?</a>')],
  ['正常登录弹窗与无关页面导航','/portal','<nav><a href="/payments">付款</a></nav>'+
    '<section role="dialog" aria-label="Sign in"><h2>帳號登入</h2>'+login+'</section>']
]) submissionCase('登录对照',name,{path,html,expected:'login'});

// Exact delay boundaries, with a deterministic simulated monotonic clock.
for (let seconds=0; seconds<=10; seconds++) {
  scenario('延迟 · '+seconds+' 秒后触发一次', {policy:{delay:seconds},expected:'login',at:seconds*1000});
}
scenario('延迟 · 缺失设置使用默认秒数',{withoutDelay:true,expected:'login',at:DEFAULT_DELAY*1000});
for (const delay of [null, false, '0', -1, 0.5, 11]) {
  scenario('延迟 · 非法值 '+JSON.stringify(delay)+' 回退到 3 秒',
    {policy:{delay},expected:'login',at:3000});
}
scenario('延迟 · 手动改选复选框立即取消',{html:withControl('<input type="checkbox" name="remember">'),
  before:c=>c.later(()=>c.event(stage.querySelector('input[type=checkbox]'),'change'),500)});
scenario('延迟 · 10 秒即将到期时出现验证码',{policy:{delay:10},
  before:c=>c.later(()=>stage.insertAdjacentHTML('beforeend','<input autocomplete="one-time-code">'),9950)});
scenario('延迟 · 0 秒仍拦截危险页面',{policy:{delay:0},path:'/payment'});
scenario('延迟 · 0 秒仍复核授权后的同源操作',{policy:{delay:0},claim:'login',
  onClaim:()=>{stage.querySelector('form').action='/transfer';}});
scenario('延迟 · 10 秒最后时刻关闭开关',{policy:{delay:10},before:c=>c.later(c.stop,9999)});
scenario('延迟 · 10 秒最后时刻失去焦点',{policy:{delay:10},before:c=>c.later(c.blur,9999)});
scenario('登录对照 · 非提交的只读无名示例栏', {html:withControl('<input type="text" readonly>'),expected:'login'});
scenario('登录对照 · 带 submit-login 名称的按钮', {html:login.replace('<button','<button name="submit-login"'),expected:'login'});
scenario('附加风险 · 只读展示框具有实际提交名称',{html:withControl('<input type="text" readonly name="recipient">')});
scenario('附加风险 · 无名但可编辑的展示框',{html:withControl('<input type="text">')});
scenario('附加风险 · 自动填充的只读展示框',{html:withControl('<input type="text" data-auto readonly>')});
scenario('附加风险 · 业务页面借用登录地址',{path:'/settings/bulk-export'});
scenario('附加风险 · 未知单页应用操作',{path:'/login#/workflow/run'});
scenario('附加风险 · 二次编码的付款路径',{html:withTarget('/%2570ayment/login')});
scenario('附加风险 · 同源认证地址带隐藏方法重写',{html:withTarget('/authenticate?_method=delete')});
scenario('附加风险 · 自定义标签中的零宽字符',{html:login.replace('<form','<form aria-label="确认删&#8203;除账户"')});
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
async function execute(t, measure=false) {
  if (t.ldap) document.body.id='login_ldap';
  stage.innerHTML = t.html ?? login;
  const timer = clock(), trusted = new WeakSet(), listeners = new Set(), claims = [];
  let claimAt, logout = 0, reads = 0, focused = t.focus !== false;
  const chrome = {runtime:{id:'mock', onMessage:{
    addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn)
  },async sendMessage(msg) {
    if (msg.op===t.unavailable) {
      if (msg.op==='claim') claims.push(msg.kind);
      throw Error('模拟后台不可用');
    }
    // Preserve the original countdown tests even when the shipping default changes.
    if (msg.op==='status') return {ok:true, login:true, renew:true, paused:false,
      ...(t.withoutDelay ? {} : {delay:3}), ...t.policy};
    if (msg.op==='claim') {claimAt=timer.performance.now();claims.push(msg.kind);t.onClaim?.();return {ok:!t.deny};}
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
    t.early?.(event);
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
    if (t.ldap && stage.querySelector('input[required]')) throw Error('未恢复原有约束');
    if (measure) {
      if (reads || logout) throw Error('延迟对照出现输入读取或意外退出');
      return {claims, claimAt, events:[...events]};
    }
    if (t.at !== undefined && t.at!==claimAt) throw Error('触发时间 '+claimAt+' ms，应为 '+t.at+' ms');
    if (reads || events.join(',') !== (t.expected || '') || claims.join(',') !== (t.claim ?? t.expected ?? '')
        || logout !== (t.logout || 0))
      throw Error('触发 ['+events+']，申请 ['+claims+']，退出 '+logout+' 次，读取 '+reads+' 次');
  } finally {
    Object.defineProperty(HTMLInputElement.prototype,'value',initial);
    for(const receive of listeners) receive({op:'stop'},{id:'mock'});
    if (t.ldap) document.body.removeAttribute('id');
    stage.replaceChildren();
  }
}

// Replay identical controls on an isolated clock at every integer setting.
// Each case runs until all checks finish, even beyond the 10-second countdown.
// A change 450 ms after readiness counts as a risk if an earlier submission
// escaped it. This measures exposure to a late signal, not a live site login.
async function compareDelays() {
  const controls = cases.filter(t=>t.group);
  const rows = [];
  for (let delay=0; delay<=10; delay++) {
    const row = {delay, positives:0, successes:0, negatives:0, unsafe:0, unsafeCases:[],
      unexpectedClaims:0, duplicateSubmits:0, medianMs:null, failures:[]};
    const times = [];
    for (const t of controls) {
      const positive = t.expected === 'login';
      if (positive) row.positives++; else row.negatives++;
      try {
        const result = await execute({...t, policy:{...t.policy, delay}}, true);
        const {claims, claimAt, events} = result;
        if (events.length > 1) row.duplicateSubmits += events.length - 1;
        if (claims.join(',') !== (t.claim ?? t.expected ?? '')) row.unexpectedClaims++;
        if (positive) {
          if (events.join(',') === 'login' && claims.join(',') === 'login' && claimAt === delay*1000) {
            row.successes++;
            times.push(claimAt);
          } else row.failures.push(t.name);
        } else if (events.length) {
          row.unsafe++;
          row.unsafeCases.push(t.name);
        }
      } catch (err) { row.failures.push(t.name+' · '+err.message); }
    }
    times.sort((a,b)=>a-b);
    if (times.length) row.medianMs = (times[Math.floor((times.length-1)/2)] + times[Math.floor(times.length/2)])/2;
    rows.push(row);
  }
  return rows;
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
  window.delayComparison = await compareDelays();
  const selected = window.delayComparison[DEFAULT_DELAY];
  const row = document.createElement('li');
  if (selected.positives === 10 && selected.successes === selected.positives &&
      selected.negatives === 50 && !selected.unsafe && !selected.unexpectedClaims &&
      !selected.duplicateSubmits && !selected.failures.length) {
    row.textContent='通过 · 默认延迟 '+DEFAULT_DELAY+' 秒，10 个登录对照成功，50 个风险场景未提交';
    passed++;
  } else {
    row.className='bad';
    row.textContent='失败 · 默认延迟对照 '+JSON.stringify(selected);
  }
  get('results').append(row);
  const total = cases.length+1;
  get('summary').textContent='完成 '+passed+' / '+total+'，失败 '+(total-passed);
  get('run').disabled=false;
};
