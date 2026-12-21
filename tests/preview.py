"""Render the actual popup in a local demo. No browser extensions or network permissions."""
from pathlib import Path
import re,sys,base64,shutil
root=Path(__file__).resolve().parents[1]
out=Path(sys.argv[1]).resolve()
if root/'extension' in (out, *out.parents): raise ValueError('Keep previews separate')
out.mkdir(exist_ok=True,parents=True)
ext=root/'extension'
png='data:image/png;base64,'+base64.b64encode((ext/'icons/48.png').read_bytes()).decode()
html=(ext/'popup.html').read_text()
DEFAULT_DELAY = int(re.search(r'id="delay"[^>]+value="(\d+)"',html)[1])
css=(ext/'popup.css').read_text()
dark=css[css.index('@media(prefers-color-scheme:dark)'):css.index('*{box-sizing')].split('{',1)[1].strip()[:-1]
script=(ext/'popup.js').read_text()
for name,state in [('first',0),('active',1),('sites',2),('privacy',3),('dark',4),('paused',5),('blocked',6),('allsites',7),('saved3',8)]:
    mock="""const originTest = 'https://portal.example.com';
const data = $STATE ? [{origin:originTest,login:true,renew:true,paused:$STATE===5,delay:$STATE===5?6:undefined},
  {origin:'https://docs.example.org',login:false,renew:true},
  {origin:'https://work.example.net',login:true,renew:false,delay:7}] : [];
if ($STATE===8) data[0].delay=3; // Explicit pre-upgrade setting, not an inherited delay.
let allDefaults = $STATE===7 ? {login:true,renew:false,delay:$DEFAULT_DELAY} : null;
if (allDefaults) data.splice(0,1,{origin:'https://bank.example.net',login:false,renew:false});
const individual = new Set(data.filter(row=>row.login||row.renew).map(row=>row.origin));
window.testGrants=[];
const chrome={
 tabs:{query:async()=>[{id:1,url:$STATE===6?'about:blank':originTest}]},
 permissions:{request:async ({origins})=>{
   window.testGrants.push(origins);
   if(window.denyGrant)return false;
   if(origins[0]!=='https://*/*')individual.add(originTest);
   return true;
 }},
 runtime:{sendMessage:async m=>{
  let idx=data.findIndex(x=>x.origin===m.origin);
  if (m.op==='set' && (!Number.isInteger(m.delay) || m.delay<0 || m.delay>10))
    return {ok:false};
  if (m.op==='defaults') {
   allDefaults=m.login||m.renew ? {login:m.login,renew:m.renew,delay:$DEFAULT_DELAY} : null;

  }
  if (m.op==='set' && (m.login||m.renew||allDefaults)) {
   if(idx<0)data.push(m);
   else Object.assign(data[idx],m);
  } else if (m.op==='remove'||m.op==='set') { if(idx>=0)data.splice(idx,1); }
  if (m.op==='resume') data[idx].paused=false;
  const entries=allDefaults ? data : data.filter(row=>individual.has(row.origin)&&(row.login||row.renew));
  return {ok:true,rows:JSON.parse(JSON.stringify(entries)),defaults:allDefaults};
 }}
};
""".replace('$STATE',str(state)).replace('$DEFAULT_DELAY',str(DEFAULT_DELAY))
    js = "(() => {"+mock+script.replace("void start();", "start().then(()=>page('"+('manage' if state in (2,7) else 'privacy' if state==3 else 'current')+"'));")+"\n})();"
    src = html.replace('icons/48.png',png).replace('<link rel="stylesheet" href="popup.css">','<style>'+css+(dark if state==4 else '')+'</style>').replace('<script src="popup.js" defer></script>','').replace('</body>','<script>'+js+'</script></body>')
    (out/(name+'.html')).write_text(src)
    if state==1: (out/'index.html').write_text(src)
    if state in (0,1,2,3,4):
        title,subtitle={
             0:('只在你选的网站启用','登录和保活，各有一个开关。'),
             1:('少点一次“登录”','Chrome 填好账号和密码后，<br>轻续为你提交一次。'),
             2:('按网站单独管理','随时移除授权，设置留在本机。'),
             3:('密码留给 Chrome','扩展不读取密码，不主动联网。'),
             4:('会话到期前自动续期','你在使用网页时，轻续可以确认<br>网站发出的会话续期提示。')}[state]
        night=state==4
        src=src.replace('</head>','''<style>
        html{width:1280px;height:800px;overflow:hidden;background:radial-gradient(ellipse at 92% 6%,#c6f5f3,transparent 53%),radial-gradient(ellipse at 54% 96%,#bfd9ff,transparent 64%),linear-gradient(120deg,#f7faff,#e6effd);color-scheme:light}
        body{margin:0;position:absolute;left:709px;top:400px;transform:translateY(-50%) scale(SCALE);transform-origin:center;border-radius:23px;overflow:hidden;box-shadow:0 36px 72px #1443791f,0 5px 16px #34467918,inset 0 0 0 1px #fff7}
        aside{position:fixed;left:108px;top:266px;line-height:1.35;color:#162943}aside div{font-size:25px;font-weight:600;display:flex;align-items:center;gap:12px}aside img{width:39px}aside b{display:block;font-size:52px;letter-spacing:-.04em;margin:32px 0 18px}aside p{font-size:24px;color:#445979;letter-spacing:.005em}
        </style>'''.replace('SCALE','1.22' if state in (2,3) else '1.48')+('''<style>html{background:radial-gradient(ellipse at 85% 10%,#1a494f,transparent 51%),radial-gradient(ellipse at 53% 100%,#20396a,transparent 62%),#0e172a}aside{color:white}aside p{color:#bccdea}body{box-shadow:0 36px 70px #0005,inset 0 0 0 1px #ffffff18}</style>''' if night else '')+'</head>')
        # Keep the marketing caption outside the transformed popup.
        src=src.replace('</body>', '''<script>const a=document.createElement('aside');a.innerHTML='<div><img src="'''+png+'''">轻续</div><b>'''+title+'''</b><p>'''+subtitle+'''</p>';document.documentElement.appendChild(a);</script></body>''')
        (out/('store-'+name+'.html')).write_text(src)

