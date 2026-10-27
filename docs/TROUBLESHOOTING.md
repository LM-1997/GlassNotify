# GlassNotify 踩坑实录

> 本项目开发过程中实测验证的技术结论，多为网上查不到的一手经验。
> 环境：Windows 11 build 26200、Electron 44、无 .NET SDK。

## 1. WinRT UserNotificationListener 路线（已放弃，结论留档）

**目标**：官方 API 读系统通知。**结论**：桌面无包进程中事件不可用、读取极慢，全路线放弃。

- `NotificationChanged` 事件订阅必然抛 `0x80070490 找不到元素`。依次试过全部无效：
  1. 不设 AUMID
  2. `SetCurrentProcessExplicitAppUserModelID("自定义AUMID")`
  3. 开始菜单 .lnk 快捷方式正式注册 AUMID（COM IShellLinkW + IPropertyStore 写
     `PKEY_AppUserModel_ID {9F4C2855-9F79-4B39-A8D0-E1D42DE4D436},5`——注册成功，
     能以自有 AUMID 发 toast，但事件仍失败）
  4. 借 PowerShell 已注册 AUMID
  5. 先完成一次 `GetNotificationsAsync`（首读成功后再订阅）
  6. 同进程先 `CreateToastNotifier` 建立 WpnService 连接
- `GetNotificationsAsync` 全量读取 10–14 秒（38 条通知；内容提取本身仅 ~0.7s）——轮询不可行
- `RequestAccessAsync` 秒回 Allowed（无授权弹窗），疑似未真正落库
- PowerShell 5.1 无法订阅 WinRT 事件（"无法订阅 Windows RT 事件"），也不能调 WinRT 静态方法

## 2. wpndatabase 直读（正解）

- 路径 `%LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db`，SQLite **WAL** 模式
- WpnService 持有该库，但**只读连接可并发直连**（`node:sqlite` `readOnly:true` 直接开，
  无需复制 db/wal；`-shm` 被锁也无所谓）
- 关键表：
  - `Notification(Id, HandlerId, Type, ArrivalTime[FILETIME], Payload[toast XML BLOB])`
  - `NotificationHandler(RecordId, PrimaryId[AUMID], HandlerType)`
  - `HandlerType ∈ app:system / app:desktop / app:immersive`（"全部应用"过滤 = 排除 system）
- 坑：`Order` 列是 18 位大整数，**溢出 JS Number**，SQL 里要 `CAST(... AS TEXT)`；
  `ArrivalTime` 同理（FILETIME → ms 用 BigInt：`ft/10000n - 11644473600000n`）
- 全量扫描毫秒级；1.5s 轮询 + 内存 `Set` diff；首扫标记已见不回放
- Phone Link 镜像通知的 AUMID：`Microsoft.YourPhone_xxx!YourPhoneNotifications_<手机包名>`
  （com.tencent.mm / com.tencent.wework），文本结构 `texts[0]=应用名 [1]=发送人 [2]=内容`
- QQ 的 AUMID 就是 `QQ`；QQ 通知 XML 带本地头像 `<image src="D:\...png">`
- 读取瞬时失败（锁/WAL 撕裂）：丢弃本轮下轮重试，连续失败重开连接

## 3. C# 零依赖编译配方（无 .NET SDK）

- 编译器：`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`（**仅 C# 5 语法**：
  无字符串插值 / `?.` / `nameof`）
- 引用清单（winmd 来自 `System32\WinMetadata\`，其余来自 GAC）：
  `Windows.UI.winmd`、`Windows.Foundation.winmd`、`Windows.ApplicationModel.winmd`、
  `Windows.Data.winmd`、`System.Runtime`、`System.ObjectModel`、
  `System.Runtime.InteropServices.WindowsRuntime`、（UIA 需加 `UIAutomationClient`、
  `UIAutomationTypes`）
- **不能用** `AsTask` 扩展（依赖 SDK 聚合 `Windows.winmd`，本机没有）——手写等待包装：
  `op.Completed = new AsyncOperationCompletedHandler<T>(…)` + `TaskCompletionSource`
- 新版通知 API 取内容：`n.Notification.Visual.Bindings[0].GetTextElements()[i].Text`
  （旧文档的 `as ToastNotification → Content` 在此元数据下 CS0039 编译不过）
- 事件 `+=` 在引用齐全后可用（最初 CS1545 是引用缺失的连锁反应）
- **cmd 脚本必须纯 ASCII**（cmd.exe 按 ANSI 代码页读，中文注释直接炸）；
  Git Bash 调 csc 要 `MSYS_NO_PATHCONV=1`（否则 `/r:` 被转成路径）
- 探测 API 的技巧：写小探针 .cs 反复编译，用 CS1061/CS0039 错误信息枚举成员

## 4. 企微/微信的 UI 现实（实测）

- **企业微信有弹窗**：`WeWorkNewTipsWindow` 窗口类（右下角 ~220×109），但**自绘渲染**——
  UIA 树只有窗体 + `PerryShadowWnd` 空子窗，无任何文本。UIA 拦截读取内容**证伪**
- **微信 4.x 无消息弹窗**：Qt 程序（`Qt51514QWindowToolSaveBits`），全部窗口只有主窗口
  "Weixin"。要内容只剩数据库解密（WeFlow 同款）或手机转发
- 微信/企微主窗口标题带未读数（`微信(3)`，含全角括号变体）——标题轮询是唯一免解密实时信号
- 注意 `EnumWindows` 匹配 "Tips" 会误捞 `tooltips_class32`（普通 tooltip）

## 5. "全部应用"卡死事故（v0.2.0 → v0.2.1）

**现象**：设置里切"全部应用"即卡死。**根因**：同时开了横幅抑制——`scope=all` 时
目标 AUMID 从个位数涨到 **356 个**，旧代码对每个 AUMID：
① 立即 `execFile('reg add')`（356 个进程同时创建）② 每次同步重写
`suppressed-aumids.json`（文件从 1 行涨到 356 行，O(n²) 同步写）→ 主进程淹没。

**修复**：并发受限队列（4 并发，其余排队）+ 批次单次持久化；
连带把 `history.jsonl` 逐条同步写改批量异步（1s 合并 flush）；
`getTargetAumids()` 缓存自愈（启动时 handler 表未加载则先加载，预置才生效）。

**教训**：对"每应用一条注册表"类操作必须批量限流，`scope=all` 会把它放大两个数量级。

## 6. Electron 测试与调试的坑

- **后台跑 electron 用 kill 会留僵尸进程**，僵尸占单实例锁 → 后续实例静默秒退
  （症状：无日志 + 磁盘缓存"拒绝访问"错误）。清理：`taskkill /F /IM electron.exe`
  （打包版进程名是 GlassNotify.exe）
- **stdout 重定向到文件 + kill = 日志全丢**（缓冲未刷）。要用 `--auto-quit=N` 让它自然退出
- 便携版（portable）启动器**不透传 stdout**，日志看目录版 `win-unpacked/`
- userData 目录名取 **productName**（`GlassNotify`）不是 name（`glass-notify`）——
  找 settings.json 别找错地方
- Electron 二进制下载失败：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；
  electron-builder 附加二进制：`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`
- 原生模块（liquid-glass）打包必须 `asarUnpack`；C# exe 走 `extraResources` +
  `app.isPackaged ? process.resourcesPath : 源码目录` 路径分流
- Git Bash 下 robocopy 的 `/E /MOVE` 会被 MSYS 转成路径——加 `MSYS_NO_PATHCONV=1`

## 7. Phone Link 镜像时有时无（运行期问题）

按概率排序：
1. 手机端"链接至 Windows"被国产 ROM 省电查杀 → 自启动 + 后台无限制 + 锁后台
2. 手机/电脑不同网时走微软云中继（国内不稳，校园网还有设备隔离）→ 尽量同 Wi-Fi
3. 电脑端 Phone Link 掉线 → 打开 Phone Link 应用看连接状态

**诊断口诀**：用户报"查不到"时先 Win+N 看通知中心——通知**在中心但没弹**是
GlassNotify 的 bug；**中心里也没有**是 Phone Link 链路断了
（手机微信→手机通知→链接至Windows→网络→电脑PhoneLink→通知中心，五环任一断都丢）。

## 8. 相似项目生态（2026-10 调研）

- 液态玻璃效果：Apple Liquid Glass（2025）引发复刻潮——web 组件
  （`liquid-glass-react` 月下载 16.5 万等 15+ 包）、Windows 原生小项目
  （`liquidock`、`liquidDX11`、`WPF-Liquid-Glass-Effect`、`FocuSD` 灵动岛）
- 但做成**通知 UI** 的只有 WeFlow（本项目第二家）；可复用的 Windows 原生实现只有
  `@hicccc77/electron-liquid-glass`（WeFlow 作者发布）
- 微信内容获取参考：WeChatMsg（42k★）、chatlog（9.2k★，Go）、PyWxDump
- QQ 完整消息源候选：NapCatQQ（10.9k★，OneBot 11，活跃）——可作第五路信号源
