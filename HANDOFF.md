# 琉璃通知 GlassNotify — 交接文档

> **日期**：2026-10-28
> **当前版本**：v0.7.0（Electron 主线）
> **分支**：`main`（Electron 版，继续优化）；`rust-port`（Rust 移植，已暂停）
> **项目位置**：`D:\AI相关\GlassNotify`

---

## 一、项目概述

集中接管 **QQ / 微信 / 企业微信 / 钉钉** 的通知，用**液态玻璃**弹窗统一展示。
通知 UI 与窗口定位复刻自 [WeFlow](https://github.com/hicccc77/WeFlow)。

**核心价值**：
- 四路信号源（通知中心数据库 / Phone Link 镜像 / HTTP 端点 / 标题未读数兜底）
- 原生液态玻璃折射效果（非 CSS 模拟）
- 多通知堆叠 + 右滑划掉（手机操作逻辑）
- 每应用专属提示音（三主题可切换 + 自定义导入）
- 通知历史持久化
- 原应用横幅抑制（接管后不再弹系统横幅）

---

## 二、当前状态（v0.7.0）

### 已完成并验证

| 功能 | 状态 | 备注 |
|---|---|---|
| 通知中心数据库直读 | ✅ | wpndatabase.db 只读并发，1.5s 轮询 |
| Phone Link 镜像分流 | ✅ | AUMID `YourPhoneNotifications_*`，含发送人+内容 |
| HTTP 接收端点 | ✅ | 端口/令牌可配，POST JSON |
| 标题未读数兜底 | ✅ | C# `--watch-titles`，Phone Link 15s 去重 |
| 液态玻璃面板 | ✅ | `@hicccc77/electron-liquid-glass`，5 面板池 |
| 堆叠通知（最多 5 张） | ✅ | 独立 5s 倒计时，窗口动态生长 |
| 右滑划掉 | ✅ | >90px 划掉，<90 回弹，拖拽时窗口加宽 |
| 亮度自适应 | ✅ | 每面板独立采样，内联 CSS 变量 |
| 提示音（三主题） | ✅ | Linux 桌面（默认）/ 风铃合成 / Mixkit 精选 |
| 自定义音效导入 | ✅ | mp3/wav/ogg/m4a/flac，优先于主题 |
| 通知历史 | ✅ | 500 条 JSONL，设置窗口查看 |
| 横幅抑制 | ✅ | 注册表 ShowBanner=0，并发受限队列 |
| 深色设置窗口 | ✅ | 无框 + 自定义标题栏 + 深色琉璃主题 |
| 开机自启 | ✅ | `app.setLoginItemSettings`，设置开关 |
| MSI 安装包 | ✅ | WiX 4.0，按用户安装免管理员 |
| Blender 渲染图标 | ✅ | 玻璃方砖+白铃铛+蓝辉光 |
| 中文名「琉璃通知」 | ✅ | 托盘/设置窗口/品牌区（技术名保持 GlassNotify） |

### 已知边界

- 仅 Windows 10 2004+（原生玻璃面板要求）
- 仅主显示器（右上角/右下角）
- 通知需进系统通知中心才被捕获
- 旧版微信 3.x 不支持
- 点击通知暂不跳转回原应用

---

## 三、架构

```
┌─ 信号源（四路独立开关）
│  ① Windows 通知中心（QQ/钉钉）→ wpndatabase.db 直读
│  ② Phone Link 镜像（手机微信/企微）→ 同上，AUMID 分流
│  ③ HTTP 端点（任意来源）→ 主进程内嵌 HTTP 服务
│  ④ 标题未读数（微信/企微兜底）→ C# EnumWindows
│
├─ 主进程 (electron/main.ts)
│  ├─ notificationDbWatcher.ts   ← 1.5s 轮询 + AUMID 分流 + XML 解析
│  ├─ notificationWindow.ts      ← 透明窗口 + 玻璃面板池 + 堆叠布局
│  ├─ notifyHttpServer.ts        ← HTTP 端点
│  ├─ history.ts                 ← 通知历史（批量异步写）
│  ├─ bannerSuppress.ts          ← 横幅抑制（注册表，并发队列）
│  ├─ settings.ts                ← 设置持久化
│  └─ listener/NotificationListener.exe（C#）
│       ← --send-test（静默 toast）+ --watch-titles（标题轮询）
│
├─ 渲染层（React 19 + Vite 双入口）
│  ├─ src/App.tsx                ← 通知窗口：堆叠状态 + 声音播放
│  ├─ src/components/NotificationToast.tsx ← 卡片（计时/手势/亮度）
│  └─ src/settings/              ← 设置窗口（深色琉璃主题）
│
└─ 打包（electron-builder 26）
   ├─ MSI（WiX 4.0）→ %LOCALAPPDATA%\Programs\GlassNotify
   └─ Portable → 单文件
```

### 关键参数（复刻 WeFlow）

| 参数 | 值 |
|---|---|
| 窗口宽度 | 344px（固定） |
| 卡片尺寸 | 320×90px |
| 卡片内缩 | 12px（投影收敛防裁剪） |
| 屏幕边距 | 20px |
| 玻璃圆角 | 16×dpr |
| 模糊 sigma | 2×dpr |
| 位移强度 | 70 |
| 色散强度 | 1 |
| 饱和度 | 1.4 |
| 堆叠上限 | 5 张 |
| 自动隐藏 | 5000ms |
| 入/退场动画 | 300ms cubic-bezier(0.4,0,0.2,1) |
| 右滑阈值 | 90px |
| 拖拽窗口加宽 | 720px |

---

## 四、构建与部署

```bash
cd D:\AI相关\GlassNotify

# 开发运行
npm install        # 首次；Electron 下载失败设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm run build      # 图标 + C# 监听器 + 主进程 + 渲染层
npm start          # 开发运行（有控制台日志）

# 打包（MSI + Portable）
npm run dist       # 产物在 release/

# 命令行自检（30 秒自动退出）
npm run test:toast
```

**打包镜像**（国内网络必需）：
```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
```

**打包前必须**：`taskkill /F /IM GlassNotify.exe`（运行实例锁文件导致 EPERM）

**C# 监听器编译**（无需 .NET SDK）：
```bash
npm run build:listener   # 用系统内置 csc.exe（C# 5 语法）
```

---

## 五、踩坑实录（重要，勿重复踩）

### 通知监听

| 问题 | 结论 |
|---|---|
| WinRT `NotificationChanged` 事件 | **不可用**（0x80070490），六种方案全失败 |
| WinRT `GetNotificationsAsync` | 单次 10-14 秒，轮询不可行 |
| **正解** | 直读 `wpndatabase.db`（SQLite/WAL，只读并发直连） |
| `Order` 列 | 18 位大整数溢出 JS Number，SQL 里 `CAST(... AS TEXT)` |
| Phone Link AUMID | `Microsoft.YourPhone_xxx!YourPhoneNotifications_<包名>` |
| QQ 的 AUMID | 就是 `QQ` |
| 企微弹窗 | `WeWorkNewTipsWindow` 自绘，UIA 无文本，**拦截路线不可行** |
| 微信 4.x | Qt 程序，无消息弹窗，仅主窗口"Weixin" |

### Electron

| 问题 | 解法 |
|---|---|
| 后台跑 electron + kill | 留僵尸进程占单实例锁 → `taskkill /F /IM electron.exe` |
| stdout 重定向 + kill | 日志全丢 → 用 `--auto-quit` 自然退出 |
| 便携版启动慢 | 每次解压 100MB + Defender 扫描 → 用 MSI 安装版（1.5s） |
| userData 目录名 | 取 **productName**（`GlassNotify`），不是 name |
| `dist` 脚本 | 曾硬编码 `--win portable` 覆盖 MSI 目标，已改 `--win` |

### "全部应用"卡死事故（v0.2.0→v0.2.1）

**根因**：`scope=all` + 横幅抑制 → 356 个 AUMID 并发起 reg.exe + 每次同步重写 JSON（O(n²)）→ 主进程淹没。
**修复**：并发受限队列（4 并发）+ 批次单次持久化 + `getTargetAumids()` 缓存自愈。
**教训**：对"每应用一条注册表"类操作必须批量限流。

### C# 零依赖编译

- 用系统 `csc.exe`（仅 C# 5 语法）
- 引用 winmd（System32\WinMetadata）+ GAC 门面程序集
- 不能用 `AsTask`（需 SDK 聚合 winmd），手写 `Completed` + `TaskCompletionSource`
- cmd 脚本必须纯 ASCII（中文注释会炸）
- Git Bash 调 csc 要 `MSYS_NO_PATHCONV=1`

---

## 六、Rust 移植状态（已暂停）

**分支**：`rust-port`（保留，未合并）

**已完成**：
- Stage 1：核心信号源（db watcher + title watcher），8MB 单进程，实测捕获真实 QQ 消息
- Stage 2：托盘 + 弹窗 + 设置 + 历史，14.3MB 单进程，无控制台

**暂停原因**：与 Electron 版差距太大（无液态玻璃、无右滑手势、无音效、UI 简陋），用户决定回到 Electron 主线继续优化。

**可复用的知识**：
- wpndatabase 直读方案在 Rust 中同样可行（rusqlite + WAL 并发）
- 本机 Rust 构建配方（GNU 工具链 + MSYS2，无 MSVC）→ `rust/PORTING.md`
- Win32 FFI 手写声明（不用 windows crate）→ `rust/src/win32.rs`

---

## 七、待优化项（按优先级）

### 用户体验（高优先级）

1. **应用屏蔽列表** — scope=all 时 ZCode/WorkBuddy 太吵，历史里右键屏蔽
2. **免打扰时段** — 如 22:00-8:00 不弹窗不响铃
3. **通知时长可调** — 3/5/10 秒/常驻
4. **点击跳转回原应用** — IApplicationActivationManager / 窗口激活
5. **QQ 标题清理** — 剥掉"(4条新消息)"后缀
6. **历史增强** — 按应用筛选、搜索、点击查看完整内容
7. **自定义提示音路径** — 允许用户放自己的 wav 到指定目录

### 技术优化（中优先级）

8. **通知重排动画** — 卡片消失后下方平滑上移（面板 30fps 跟随）
9. **轮询自适应** — 空闲降频 3s，密集提速 0.8s
10. **空闲内存优化** — 通知窗口和面板 3 分钟空闲后销毁（省 ~120MB）
11. **多显示器支持** — 跟随鼠标所在屏
12. **KDE Connect AUMID 接入** — 用户装了 KDE Connect，通知会进通知中心
13. **NapCatQQ 接入** — OneBot 协议，完整 QQ 消息流（第五路信号源）
14. **ntfy 跨网中转** — 手机不在同一 Wi-Fi 时的推送通道

### 打包与分发（低优先级）

15. **NSIS 安装版** — 开始菜单 + 可选开机自启 + 卸载器
16. **自动更新** — electron-updater
17. **Defender 排除引导** — 安装后提示加排除项

---

## 八、用户偏好与已锁定决策

| 决策 | 状态 |
|---|---|
| 通知位置 | 右上角（WeFlow 一致），可切右下角 |
| 旧版微信 3.x | 不支持（明确不管） |
| Phone Link | 已配对，作为微信/企微内容主信号源 |
| Phone Link 断流 | 手机端后台被杀为主因，已加白名单建议 |
| KDE Connect | 用户已安装试用中 |
| 提示音 | Linux 桌面标准音（默认），嫌合成的难听 |
| 横幅抑制 | 已开启（scope=all + suppressBanners） |
| 监听范围 | 全部应用（用户选择） |
| Rust 移植 | 已暂停，回到 Electron 主线 |
| 中文名 | 琉璃通知（UI 层），技术名 GlassNotify |

---

## 九、文件索引

| 文件 | 用途 |
|---|---|
| `README.md` | 用户手册（快速开始/机制/边界） |
| `docs/ARCHITECTURE.md` | 架构详解（模块/数据流/IPC/参数） |
| `docs/TROUBLESHOOTING.md` | 踩坑实录（一手经验） |
| `CHANGELOG.md` | 版本历史（0.1.0 → 0.7.0） |
| `rust/PORTING.md` | Rust 移植路线图与构建配方 |
| `scripts/gen-icon.js` | 程序化图标生成（备用） |
| `scripts/gen-sounds.js` | 合成风铃提示音生成 |
| `scripts/render-icon.py` | Blender 渲染图标脚本 |
| `resources/sounds/` | 提示音（glass/mixkit/freedesktop 三主题） |
| `resources/icon-512.png` | Blender 渲染原图（512×512） |

---

## 十、快速上手（新会话）

```bash
# 1. 确认环境
cd D:\AI相关\GlassNotify
git branch          # 应在 main
node --version      # v26+
npm --version       # v11+

# 2. 构建
npm run build

# 3. 运行
npm start           # 开发模式（有日志）
# 或直接运行安装版：
# %LOCALAPPDATA%\Programs\GlassNotify\GlassNotify.exe

# 4. 验证
# 托盘右键 → 发送测试通知 → 右上角应弹玻璃卡片 + 提示音

# 5. 打包
npm run dist        # 产物在 release/
```

---

*文档生成于 2026-10-28，由 ZCode 会话自动整理。*
