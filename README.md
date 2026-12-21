# 轻续 1.1.2

[![回归测试](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/regression.yml/badge.svg)](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/regression.yml)
[![Windows 和 macOS](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/desktop.yml/badge.svg)](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/desktop.yml)

> 早期测试包 1.0.0 与 1.0.1 可能把同源的非登录请求当作登录提交。请先停用旧版，再换用此修复版。仅对你信任、允许自动登录的普通登录页启用。涉及支付、删除、签批或管理员操作的域名请保留手动登录。

Chrome 120 及以上版本的 Manifest V3 扩展。源码就是实际发布的 JavaScript、HTML 和 CSS，零运行依赖，无需安装 Node 或编译。

**[1.1.2 本地测试包](https://raw.githubusercontent.com/FarmerJohnLYH/qingxu-chrome/71047e4bcdd9662ef141edc5d3bdf7d96026755b/dist/Qingxu-1.1.2.zip)** · [Chrome 应用商店](https://chromewebstore.google.com/detail/bplfkcihcpekdoinmlchhdkbfbifdofl) · [GitHub Releases](https://github.com/FarmerJohnLYH/qingxu-chrome/releases)

请在 `chrome://extensions` 核对实际版本。商店版和解压版请只启用一个，避免重复提交。

## 1.1.2 修复

旧版启动时直接调用 `chrome.storage.local.setAccessLevel`。浏览器没有这个方法时，Chrome 会报 `Service worker registration failed. Status code: 15`，弹窗即使能显示当前域名，也无法读取设置。1.1.2 先注册后台监听，再检查方法是否可用。

- 在支持该接口的浏览器中，轻续继续把本机设置限制在受信任的扩展环境内。如果调用失败，自动操作会停止，弹窗会提示重试。
- 在不支持的浏览器中，轻续使用 Chrome 原有的扩展本地存储。此时浏览器无法额外隔离本扩展自己的内容脚本。轻续的内容脚本没有直接访问存储的代码，只能通过后台请求当前站点的状态。普通网页没有获得扩展存储权限。
- 没有增加任何权限，未更改登录表单识别及提交逻辑。Jenkins 构建参数页可以设置站点开关，轻续不会因此触发构建。

**从解压版升级**　关闭旧版轻续，将 ZIP 内容覆盖到原目录，确认 `manifest.json` 位于该目录第一层。在 `chrome://extensions` 重新加载或开启轻续，确认版本为 1.1.2，再刷新目标网页。不要同时启用两份轻续。

### 1.1.2 验证范围

- [Windows 与 macOS](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50717651291) 验证安装包启动、设置读取及权限检查。另用 Windows Chrome 120 进行首次加载和重启验证。
- [Linux Chrome 139、稳定版与 Beta](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50717651230) 验证工具栏开关、模拟构建参数页、Gerrit 登录与错误拦截、会话续期、撤权和防重复提交。旧版浏览器只使用隔离的模拟网页。公开练习站单独使用稳定版。
- [兼容性单测](tests/worker.test.cjs) 覆盖接口缺失、不是函数、同步抛错、异步拒绝和正常启用保护。测试使用虚构数据，没有访问企业内网。

1.1.2 ZIP 的 SHA-256 为 `1ad25df706fb21a1db7994525400df498fefbb0962ceb43e157daee5ce5eafd7`。

## 1.1.1 历史修复

- 当前网站不再等其他标签页完成脚本注入或回应。读取失败会自动重试一次，再失败可点「重新检查」。保存超时后可手动重新读取状态，不会重复发送开关操作。
- 支持 Chrome 先填好、用户再启用扩展的经典 Gerrit LDAP 登录页。只有标准四控件、同一地址的 HTTPS 登录 POST、两个原生自动填充标记及浏览器非空校验都满足时才会尝试。出现登录错误、额外验证或手动编辑时请自行处理。
- 开启「自动登录」后请关掉弹窗，让网页回到前台。若 Chrome 只展示填充预览，按一次 Tab 或从 Chrome 的下拉框中选择账号。无需向轻续提供密码。

### 1.1.1 回归

| 环境 | 验证结果 |
| --- | --- |
| [Chrome 稳定版和 Beta，Linux](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50712174315) | 已安装的工具栏弹窗 5 项、Gerrit 8 项、会话 16 项、风险与取消 14 项通过。两种本地登录表单各提交一次，冷却期内没有重复提交。 |
| [Windows x64 和 macOS ARM64](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50711304137) | 每个平台通过 7 项安装检查、271 项模拟表单检查和 27 项模拟弹窗检查。无头运行，未在这两个系统上测试原生密码填充。 |
| [公开练习站](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50712174315) | 3 站按一次 Tab 后各登录一次，1 站带有新密码标记，被拦截且未发送表单。 |

Gerrit 用例使用临时 Chrome 配置和虚构账号，拦截测试域名的全部请求。登录页模拟 HTTP 401 与同路径 POST，按一次 Tab 确认 Chrome 填充，然后授权测试主机。在工具栏弹窗启用自动登录后，程序检查原页面上的提交次数、冷却和错误页。未连接任何企业内网。

ZIP 的 SHA-256 为 `c7d121923419cdfb25942c10f0a7c7f7dc071af907ac56fb7bc07be653eb49ad`。

## 1.1.0 历史测试

[一图看回归结果](docs/Qingxu-1.1.0-QA.png) · [延迟设置三方案](docs/Qingxu-1.1.0-Review.jpg) · [隐私政策](https://qingxu-chrome-privacy.farmerjohnlyh.chatgpt.site/)

![轻续的实际设置界面，示例网站开启了自动登录、3 秒倒计时和会话保活](docs/images/login.jpg)

50 个专门设计的非登录表单均未被误提交。另在 Chrome 原生填充、0 秒延迟下验证 12 个风险用例，也未发现误提交。4 个公开练习站中，3 个在按一次 Tab 后登录成功，1 个标明新密码的页面被拦截。没有一个站点在这轮测试中实现全程零操作。结果来自 Linux 测试环境，不能推断内网网站的成功率。

| 系统和 Chrome for Testing 版本 | 通过项目 | 覆盖范围 |
| --- | --- | --- |
| [Ubuntu 稳定版及 Beta](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50480299408) | 各 336 / 336 | 包含原生密码填充、续期和撤权测试。4 个公开练习站另计 |
| [Windows x64 和 macOS ARM64 稳定版](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50483443174) | 各 274 / 274 | 无头模式。7 项已加载扩展的检查，247 项模拟表单和 20 项模拟弹窗检查 |

所有任务使用同一个 1.1.0 ZIP。Windows 和 macOS 未验证原生填充或在线登录。两组结果含相同用例，不能相加估算网站覆盖量。

<details>
<summary>查看实测结果和设计对比图</summary>

![1.1.0 回归简报，含基线对比、公开站结果和测试局限](docs/Qingxu-1.1.0-QA.png)

![三套延迟交互草案。当前版本采用首页滑杆和页面内取消](docs/Qingxu-1.1.0-Review.jpg)

[自动化测试记录](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/runs/50480299408) · [逐项测试报告](docs/Qingxu-1.1.0-QA.html) · [交互演示](docs/Qingxu-Delay-Review.html)。后两项可下载至本地打开。

</details>

## 使用

1. 推荐在电脑上打开 [Chrome 应用商店](https://chromewebstore.google.com/detail/bplfkcihcpekdoinmlchhdkbfbifdofl)，点击「添加至 Chrome」。若之前加载过解压版，请先停用旧副本，安装后重新确认网站授权和延迟设置。需要离线安装时，解压 ZIP，打开 `chrome://extensions` 并开启开发者模式，点「加载已解压的扩展程序」，选中直接包含 manifest.json 的文件夹并保留它。若使用源码包，请选 extension 子目录。
2. 打开你信任的 HTTPS 登录页，点击轻续。先打开「自动登录」，按 Chrome 的提示授予该主机权限。关掉弹窗，让网页回到前台。首次授权前已完成填充的非必填表单可能需要重载一次。Chrome 要求验证身份、点击或选择账号时，请照常操作。
3. 开启自动登录时，按站点设置 0～10 秒延迟，默认 3 秒。等待期间可在页面右下角点「取消」，本页不再尝试。0 秒通过检查后立即申请提交，没有取消窗口。浏览器可能仍需一次按键、点击或账号选择。
4. 如网站提供会话续期弹窗且公司允许，可以单独开启「会话保活」。没有续期提示的网站无需启用此项。不同端口、子域名和跳转后的统一认证站点需要分别配置。
5. 识别到明确的退出按钮或登出路径后会暂停本次浏览器会话中的自动操作。再次使用时点击「恢复自动操作」。无法覆盖所有自定义退出操作，共用电脑或离开前建议关闭两个开关。
6. 在「管理网站」移除授权，或关闭本站两个开关。企业管理的浏览器可能限制本地加载或网站权限，请遵守组织的设置。

[深色模式](docs/images/dark.jpg) · [按网站管理](docs/images/sites.jpg) · [隐私说明](docs/images/privacy.jpg)。界面截图使用示例域名和模拟开关状态。

## 触发范围

- 自动登录仅在顶层、前台且窗口获得焦点时运行。只接受明确登录按钮、单一用户名和密码框、同源 HTTPS POST、无提交目标覆盖、表单校验通过的页面。两个字段都必须命中浏览器的自动填充状态，非必填项通常还需观察到可信的填充事件。仅对上述经典 Gerrit 表单，错过事件时会临时添加 required 让浏览器检查非空，并在同一段同步代码内恢复原属性，不读取字段值。扩展不能判断填充来自哪个密码库，也不能让 Chrome 强制填充。手动修改后本页停止自动提交。
- 要求页面是明确的登录入口、门户或首页，且目标路径属于可识别的登录端点。遇到敏感标题、改密或交易路由、未知隐藏参数、附加授权、表单动态转向时停止。网站自行编写的 JavaScript 和后端业务逻辑无法由表单外观完全识别。不支持的情况请手动登录。
- 等待结束和后台许可返回后复核控件、提交目标、授权和前台状态。原生 requestSubmit 保留验证及网页提交事件。每份文档最多触发一次，同来源跨标签冷却 120 秒，不尝试猜测登录结果。遇到手动提交、识别到验证码、新密码、额外控件或可疑目标时停止。无法保证识别所有自定义认证步骤。
- 保活需要可见的标准对话框、有明确到期提示、唯一明确的续期按钮，以及 5 分钟内该页发生过可信交互。每次提示最多确认一次，同来源冷却 60 秒。普通「确定」「继续」或含输入框的弹窗不会被确认。只触发网站现有操作，无定时网络请求、页面刷新或伪造活动。
- 不支持 HTTP、嵌套登录框、只靠自定义点击逻辑的表单、跨源提交、自动跨站 SSO 跳转和无提示强制过期。不会处理验证码或二次验证。页面改版可能需要手工登录。

## 权限与数据流

- activeTab 用于打开弹窗时获取当前页面，scripting 用于注册和更新顶层隔离脚本，storage 用于站点设置和防重。
- optional_host_permissions 中的 https://*/* 是可选范围。安装时无网站授权，开启开关时只申请当前主机。Chrome 主机授权跨端口，后台再次检查精确来源。主动操作前还会复核网站权限和前台页状态。无 tabs、cookies、webRequest、debugger、历史记录、原生消息或剪贴板权限。
- 本地配置仅含来源、两个布尔开关和等待秒数。短期 session 存储仅含操作时间、文档标识及暂停状态。扩展不记录按键字符，不读取账号或密码输入框的值、Cookie 或令牌。脚本不包含直连网络、遥测、远程资源或远程更新代码。浏览器仍按自己的更新策略管理扩展。
- Chrome 的网站授权在技术上可以接触网页 DOM。当前代码主动避开输入值。扩展页的 connect-src 'none' 不约束第三方网站，网页可能自行发请求、运行提交处理程序或重定向。请只授权可信站点。Chrome 本身及站点的网络请求不受轻续控制。

## 验证与重建

- Node 22+ 在项目根目录运行 `node --test tests/*.test.cjs`。
- Python 3 运行 `python tests/build_dom.py out`，打开 out/dom.html，点击「运行全部测试」。该套件替换浏览器填充标志、焦点、来源、时钟和 Chrome API，用真实 HTML 控件与浏览器表单校验验证行为。测试页阻止表单外送。只填写虚构内容。
- 用 `python tests/preview.py out` 生成本地模拟弹窗及商店展示页。演示开关只操作示例数据，无法修改浏览器配置。
- 用 `python build.py` 生成 Chrome 商店安装 ZIP。不打包此文档、测试和商店素材。
- 真实环境验收建议在隔离的 Chrome 配置和经批准的 HTTPS 测试站上使用虚构账号。先让 Chrome 记住测试凭据，开启对应开关，观察提交计数。核对 120 秒内多次刷新只提交一次、手填和验证码时不提交、主动退出暂停、切换后台不续期、去除授权后不再运行。不要使用真实公司密码做调试、录屏或提交给审核人员。

## 复现兼容性测试

打开 [Linux 回归任务](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/regression.yml)，选择 Run workflow。测试从打包 ZIP 解压加载正式扩展。offline、chrome139 和 beta 使用隔离的 Chrome for Testing、虚构凭据和合成页面，public 只检查公开的练习登录站点。各任务把逐项结果写入 out/results.json。

[桌面端补测](https://github.com/FarmerJohnLYH/qingxu-chrome/actions/workflows/desktop.yml) 直接读取 dist 中的发布包并核对源码，在 Windows 和 macOS 临时配置中加载，检测默认无站点权限、无动态脚本等初始状态，并运行模拟页面和弹窗用例。结果写入 out/desktop.json。仅测试工具需要联网安装依赖或访问练习站，所有测试文件都排除在扩展 ZIP 之外。

[本地数据处理说明](docs/privacy.html)

## 许可证

[MIT](LICENSE)
