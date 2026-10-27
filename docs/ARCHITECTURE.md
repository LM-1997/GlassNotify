# GlassNotify 架构详解

> 配套 [README](../README.md)（使用手册）与 [踩坑实录](TROUBLESHOOTING.md)（问题排查）。
> 本文面向后续开发/维护，记录模块职责、数据流、关键参数与协议。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 运行时 | Electron 44（Node 24） | 主进程承载全部逻辑 |
| UI | React 19 + Vite 8 双入口 | `index.html`（通知窗口）/ `settings.html`（设置窗口） |
| 玻璃效果 | `@hicccc77/electron-liquid-glass` 0.4 | DXGI/DDA + D3D11 + DirectComposition 原生折射面板 |
| 通知读取 | `node:sqlite`（内置） | 只读直连 Windows 通知中心 SQLite 库 |
| 辅助进程 | C#（系统内置 csc.exe 编译） | toast 发送 + 窗口标题监视，零外部依赖 |
| 打包 | electron-builder 26 | portable + win-unpacked |

## 目录结构

```
GlassNotify/
├── electron/                    主进程（tsc → dist-electron/）
│   ├── main.ts                  入口：装配各模块、托盘、设置窗口、IPC、CLI 旗标
│   ├── notificationWindow.ts    通知窗口控制器（堆叠布局、玻璃面板池、拖拽）
│   ├── notificationDbWatcher.ts 通知中心数据库轮询（两路信号分流）
│   ├── notifyHttpServer.ts      HTTP 接收端点
│   ├── history.ts               通知历史（批量异步持久化）
│   ├── bannerSuppress.ts        原应用横幅抑制（注册表，并发受限队列）
│   ├── settings.ts              设置持久化（userData/settings.json）
│   ├── icon.ts                  托盘图标（运行时 PNG 生成）
│   └── listener/
│       ├── NotificationListener.cs  C# 辅助进程源码
│       └── build-listener.cmd       csc 编译脚本（无需 .NET SDK）
├── src/                         渲染层（vite → dist/）
│   ├── App.tsx                  通知窗口入口：堆叠状态 + 布局上报
│   ├── components/NotificationToast.tsx  卡片组件（计时/手势/亮度）
│   └── settings/                设置窗口入口 + UI
├── shared/types.ts              主进程与渲染层共享类型
├── scripts/gen-icon.js          应用图标生成（256×256 PNG）
└── release/                     打包产物
```

## 数据流：四路信号 → 一张玻璃卡片

```
① Windows 通知中心（QQ/钉钉）        ② Phone Link 镜像（手机微信/企微）
   WpnService 写库                      手机"链接至Windows" → 通知中心
        │                                    │
        └────────────┬───────────────────────┘
                       ▼
        notificationDbWatcher（1.5s 轮询 wpndatabase.db）
          · 全量扫描 toast 行 + 内存 Set diff（首扫标记已见不回放）
          · AUMID 分流：YourPhoneNotifications_* → phoneLink 信号
            （texts[0]=应用名 [1]=发送人 [2]=内容）
            其余 → windows 信号（texts[0]=标题 [1]=正文）
          · 提取 <image src> 为头像（file:/// 归一化）
                       │
③ HTTP 端点 ──────────┤  POST /notify?token=… {app,title,body}
④ 标题未读数 ──────────┤  C# --watch-titles：EnumWindows 扫"微信(N)"
                       │  （Phone Link 15s 内有内容通知时去重）
                       ▼
        main.deliver() → history.add() + controller.deliver()
                       ▼
        notificationWindowController → 渲染层 'notification:show'
                       ▼
        App.tsx 入栈（上限 5，最新在底）→ 卡片组件
          · 独立 5s 倒计时 / 右滑手势 / 亮度配色
          · rAF 后上报 'notification:layout'（各卡片矩形 + 总高）
                       ▼
        主进程：窗口 setSize + 面板池逐卡 setBounds/show
```

## 通知窗口与玻璃面板（复刻 WeFlow 的关键参数）

**几何**（`notificationWindow.ts`）：

- 基础窗口 344×114（宽固定 344，高随卡片数 `24 + 102×N` 动态生长，上限 5 卡 ≈ 534）
- 主屏 workArea 右上角：`x = wa.right − 344 − 20`，`y = wa.top + 20`（右下角模式随高度上移）
- 卡片 320×90，四周 12px 留白（投影收敛在窗口内，避免透明窗口裁剪脏边）
- 卡片槽位 102px（90 卡片 + 12 间距），绝对定位 `top: index×102`

**窗口属性**：`frame:false, transparent:true, hasShadow:false, alwaysOnTop(screen-saver 级),
skipTaskbar:true, focusable:false, type:'toolbar'`；显示用 `showInactive()`，
隐藏态 `setIgnoreMouseEvents(true, {forward:true})` 点击穿透。

**玻璃面板池**：

- 预建 5 个面板（每 200ms 错峰创建一个，单个约 150ms），通知路径零创建开销
- 面板参数（与 WeFlow 一致）：`cornerRadius=16×dpr`、`blurSigma=2×dpr`、
  `displacementScale=70`、`aberrationIntensity=1`、`saturation=1.4`、
  `capturePolicy='dda-only'`、`anchorWindow=通知窗口`
- 每面板 3 个亮度采样带（整卡/标题区/正文区），`onLuma` 节流 100ms 转发渲染层，
  卡片按 index 对应面板、用**内联 CSS 变量**独立配色（深桌面浅字/浅桌面深字）
- dpr 变化（显示器缩放调整）时销毁重建整个面板池

**堆叠协议**（渲染层 → 主进程 `notification:layout`）：

- `{cards: [{x,y,width,height}...], height}`——卡片矩形为窗口 CSS 坐标，
  主进程换算物理像素 `setBounds`
- 新卡从底部进入（旧卡不动，面板无需跟随）；卡片移除时其余卡片**瞬时**补位
  （不做位移动画——面板无法跟随动画，避免玻璃与卡片错位）
- 入场/退场动画 300ms `cubic-bezier(0.4,0,0.2,1)`，opacity+scale(0.96)，
  与面板 `show(120)`/`hide(240)` 淡入淡出同步

**右滑手势**（卡片组件）：

- Pointer capture 跟踪，位移 >6px 判定拖拽；卡片 `translateX(dx) + rotate(dx×0.025°, 上限 6°)` 渐隐
- 拖拽开始 → `notification:dragStart`：窗口临时加宽到 720（给右滑让位，超出屏幕边缘），
  该卡面板 `hide(120)`（玻璃"脱手"）
- 松手：dx > 90px → 划掉（滑出 460px + 渐隐后移除）；否则回弹 + 面板回归
- 无位移的松手 = 点击 = 关闭

## IPC 通道清单

| 通道 | 方向 | 载荷 | 用途 |
|---|---|---|---|
| `notification:show` | 主→渲染 | `NotificationData` | 新通知入栈 |
| `notification:luma` | 主→渲染 | `{index, bands}` | 面板亮度采样（节流 100ms） |
| `notification:layout` | 渲染→主 | `StackLayout` | 堆叠矩形上报 → 窗口尺寸 + 面板对齐 |
| `notification:dragStart` | 渲染→主 | `index` | 拖拽开始：窗口加宽 + 面板淡出 |
| `notification:dragEnd` | 渲染→主 | `index, dismissed` | 拖拽结束：窗口收回 + 面板回归 |
| `notification:cardHide` | 渲染→主 | `index` | 卡片退场动画开始：面板同步淡出 |
| `notification:close` | 渲染→主 | — | 堆叠清空：隐藏窗口与全部面板 |
| `notification:ready` / `received` | 渲染→主 | `deliveryId` | 渲染层就绪 / 投递 ACK（去重） |
| `settings:get/set` | invoke | `AppSettings` | 设置读写（变更即时生效） |
| `history:list/clear` | invoke | — | 通知历史 |
| `net:info` | invoke | `{lanIp, port, token}` | HTTP 端点信息展示 |
| `settings:send-test` | 渲染→主 | — | 设置窗口里的测试按钮 |

## C# 辅助进程（electron/listener/NotificationListener.exe）

用系统内置 `csc.exe`（.NET Framework 4.8，**仅 C# 5 语法**）编译，无需 .NET SDK。
模式：

- `--send-test [aumid]`：默认自有 AUMID `LM.GlassNotify.Listener`（开始菜单 .lnk 注册），
  `ToastNotification.SuppressPopup=true` 静默入通知中心——不弹系统横幅、无声音，
  由 GlassNotify 弹玻璃卡片，用于链路自检
- `--watch-titles`：每秒 `EnumWindows`+`GetWindowText` 扫微信/企微主窗口标题未读数
  （`微信(N)`/`企业微信(N)`，含全角括号），增量时 JSONL 输出到 stdout
- `--dump` / 常驻监听：WinRT `UserNotificationListener` 诊断模式（事件不可用，仅留档）

编译引用与坑见 [踩坑实录](TROUBLESHOOTING.md#c-零依赖编译配方)。

## 设置模型（userData/settings.json）

```jsonc
{
  "position": "top-right",        // top-right | bottom-right
  "scope": "im",                  // im=仅四大IM | all=全部应用（排除系统通知）
  "sources": { "windows": true, "phoneLink": true, "http": true },
  "httpPort": 37700,
  "httpToken": "9a8957b5",        // 首次运行随机生成
  "suppressBanners": false        // 横幅抑制（注册表 ShowBanner=0，批量队列）
}
```

变更通过 `SettingsStore.onChange` 即时生效：位置 → 窗口/面板重定位；
信号源 → watcher 分流开关 + HTTP 服务启停；横幅抑制 → 预置/恢复。

## 构建与打包

```
npm run build   = gen:icon（scripts/gen-icon.js → resources/icon.png 256×256）
                + build:listener（csc → electron/listener/*.exe）
                + build:electron（tsc → dist-electron/）
                + build:renderer（vite 双入口 → dist/）
npm run dist    = build + electron-builder --win portable → release/
```

打包要点：

- `LISTENER_EXE`：`app.isPackaged ? process.resourcesPath/listener/… : 源码目录`
  （extraResources 把 exe 拷到 `resources/listener/`）
- `asarUnpack: node_modules/@hicccc77/electron-liquid-glass/**`（原生模块不能进 asar）
- userData 目录名取 **productName**（`GlassNotify`），不是 package name
- 构建镜像：`ELECTRON_MIRROR` + `ELECTRON_BUILDER_BINARIES_MIRROR`（npmmirror）

## 调试与测试技巧

- 端到端自检：`npx electron . --send-test --auto-quit=30000`（4s 后投静默 toast，
  30s 自然退出——**不要用 kill 杀进程**，会留僵尸占单实例锁且丢 stdout 日志）
- 堆叠验证：连发多次 `electron/listener/NotificationListener.exe --send-test`
- 标题监视验证：`powershell -Command "$host.UI.RawUI.WindowTitle='微信(5)'; Start-Sleep 20"`
  （假窗口须在 watcher 首扫**之后**创建才算增量）
- HTTP 端点：`curl -X POST "http://127.0.0.1:37700/notify?token=<令牌>" -d '{...}'`
- 僵尸进程清理：`taskkill /F /IM electron.exe`（打包版进程名 GlassNotify.exe）
