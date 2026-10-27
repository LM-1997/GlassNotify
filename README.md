# GlassNotify

集中接管 **QQ / 微信 / 企业微信 / 钉钉** 通知的液态玻璃通知中心。
通知 UI 与窗口定位复刻自 [WeFlow](https://github.com/hicccc77/WeFlow)（原生液态玻璃面板）。

> 当前版本 **v0.3.0**（2026-10-09）。文档索引：
> [架构详解](docs/ARCHITECTURE.md) · [踩坑实录](docs/TROUBLESHOOTING.md) · [版本历史](CHANGELOG.md)

## 效果

- 新消息到达 → **右上角**弹出液态玻璃通知卡片（真实折射/色散/背景模糊，非 CSS 模拟）
- **提示音**：双主题可选——程序合成的"玻璃风铃"或 Mixkit 精选（免费商用音效），
  每个 IM 专属音色；支持导入本地音频自定义任意应用的音效（优先于主题）
- **多通知堆叠**：最多 5 张卡片纵向叠放，窗口随卡片数动态生长；每张独立 5 秒倒计时
- **右滑划掉**：按住卡片向右拖动（超过 90px 松手即划掉，不足则回弹），手机操作逻辑
- 位置与 WeFlow 一致（主显示器工作区右上角 20px 边距，可在设置中切换右下角）
- 每张卡片根据其背后的桌面亮度独立自适应文字深浅色
- 点击卡片或关闭按钮即消失；托盘常驻（双击托盘图标打开设置）

## 快速开始

```
npm install          # 首次；Electron 下载失败时设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm run build        # 图标 + C# 监听器 + 主进程 + 渲染层
npm start            # 开发运行
npm run dist         # 打包 Windows 便携版（release/ 目录）
```

打包产物（`release/`）：

- `GlassNotify-Setup-x.y.z.msi` — **MSI 安装版（日常使用推荐）**：双击安装到
  `%LOCALAPPDATA%\Programs\GlassNotify`（免管理员），带开始菜单/桌面快捷方式，
  "设置 → 应用"可卸载；启动约 1.5 秒
- `GlassNotify-Portable-x.y.z.exe` — 单文件便携版，拷给别人用（每次启动解压到临时目录，慢）
- `win-unpacked/GlassNotify.exe` — 目录版，开发调试用

日常操作：

- 托盘右键 → **设置**（或双击托盘图标）：信号源开关、通知位置、监听范围、HTTP 端点、横幅抑制、通知历史
- 托盘右键 → **发送测试通知**：投一条**静默**系统 toast（`SuppressPopup`，不弹系统横幅、无声音），
  GlassNotify 应在 1.5 秒内弹出玻璃卡片
- 命令行自检（30 秒自动退出）：`npm run test:toast`

## 监听机制

**四路信号，设置中可独立开关：**

| 信号源 | 覆盖应用 | 内容 | 原理 |
|---|---|---|---|
| Windows 通知中心 | QQ、钉钉等本机应用 | 发送人 + 消息预览 + 头像 | 直读 wpndatabase.db（1.5s 轮询） |
| Phone Link 镜像 | 手机微信、企业微信 | 发送人/群 + 消息内容 + 应用图标 | 手机"链接至 Windows"转发到通知中心，同样从库里读 |
| HTTP 端点 | 任意（手机转发 App / 脚本） | 自定义 | 主进程内嵌 HTTP 服务，POST 推送 |
| 标题未读数（兜底） | 微信、企业微信 | "收到 N 条新消息" | 轮询主窗口标题（Phone Link 15s 内有内容通知时自动去重） |

- **无需任何额外权限**（Phone Link 的授权在手机端"链接至 Windows"里完成）
- 只捕获 GlassNotify **启动之后新到达**的通知
- QQ/钉钉前提：系统设置里对应应用的「通知」总开关需开启（「显示横幅」可由 GlassNotify 抑制）
- Phone Link 前提：手机与电脑已配对且通知镜像开启；镜像时有时无多为手机端后台被省电查杀，
  给"链接至 Windows"加后台白名单可大幅改善
- HTTP 端点：设置窗口显示转发 URL（含令牌，点击复制），POST JSON `{app, title, body}`

**接管行为**：设置中可开启「抑制原应用横幅」——对已接管的 AUMID 写注册表
`ShowBanner=0`（并发受限队列批量写入），通知仍进通知中心（可读）但不再弹系统横幅；
关闭开关自动恢复。微信/企微本就不发系统通知，不受影响。

**通知历史**：弹过的通知持久化 500 条（`userData/history.jsonl`，批量异步写），
设置窗口可查看、可清空。

## 目标应用过滤

`electron/notificationDbWatcher.ts` 中按 AUMID 匹配：`Weixin` / `QQ` / `WXWork` / `DingTalk`
（及常见变体）。新 IM 接入只需在 `IM_AUMID_PATTERNS` 与 `APP_NAME_MAP` 加一行。

## 已知边界

- 仅 Windows 10 2004+（原生玻璃面板要求；面板不可用时自动降级为半透明卡片）
- 仅主显示器（右上角/右下角，与 WeFlow v1 行为一致）
- 通知需进入系统通知中心才会被捕获（各 IM 的"横幅"可关，"通知中心"需保持开启）
- 旧版微信 3.x 自绘弹窗不走系统通知，不支持；微信 4.x 无消息弹窗（Qt 自绘 UIA 无文本）
- 点击通知暂不跳转回原应用

## 路线图

- 点击跳回原应用（IApplicationActivationManager / 窗口激活）
- 免打扰时段 / 黑白名单
- 多显示器与 top-center 位置
- 离线转发（Server酱 / PushDeer）
- 微信完整内容（脱离手机）：密钥提取 + SQLCipher 解密（参考 chatlog / WeChatMsg），
  或接入 NapCatQQ（OneBot）作为第五路信号源
