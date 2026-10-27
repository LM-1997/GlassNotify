# Rust 移植方案与路线图

> 分支 `rust-port`。目标：把内存从 Electron 版的 **~803MB（5 进程工作集）** 降到原生水平。
> **Stage 1 实测（2026-10-28）：核心 8MB 单进程，完整捕获 QQ 真实消息（发送人+内容）与测试通知。**

## 评估结论（2026-10-28）

**可行，且值得做。** 依据：

| 项 | Electron 现状 | Rust 实测/预期 |
|---|---|---|
| 内存 | ~803MB / 5 进程 | **核心 8MB 单进程**；加 UI/玻璃后预计 50-80MB |
| 体积 | 100MB+ 运行时 | 343KB exe（+1.1MB sqlite3.dll） |
| 启动 | ~1.5s | <100ms |
| 工具链 | — | 本机 cargo 1.99.1 + MSYS2 MinGW（见下） |

**风险与长杆**：液态玻璃面板是 Node 原生模块，Rust 侧需用 `windows` crate 重实现
DXGI Desktop Duplication + D3D11 位移/色散着色器 + DirectComposition 管线——
技术全部有公开 API，但这是移植里工作量最大的部分（估 1-2 周）。
UI 层（堆叠/右滑/动画）在 egui/slint 里重做约 3-5 天。

## 分阶段路线

- **Stage 1（已完成并实测验证）**：核心信号源——`rust/`
  - `db.rs`：wpndatabase 直读（rusqlite，只读并发 WAL，全量 diff；两阶段借用避免借用冲突）
  - `title.rs`：微信/企微窗口标题未读数（手写 user32 导入，GNU ld 直链 System32 DLL）
  - `notify.rs`：数据结构、AUMID 过滤/映射、toast XML 解析、FILETIME 转换
  - `main.rs`：CLI 验证壳（1.5s/1s 双轮询 + stdout）
  - 实测：真实 QQ 消息（爪子一周年群：发送人+内容）与测试通知均完整捕获；8MB 内存
- **Stage 2**：托盘 + 设置 + 历史（`tray-icon` + 配置 JSON + egui 设置窗）
- **Stage 3**：通知窗口（egui/slint 透明置顶窗、堆叠、右滑手势、提示音 `rodio`）
- **Stage 4**：液态玻璃面板（windows crate：DDA 采集 + D3D11 着色器 + DComp 锚定）
- **Stage 5**：WinRT toast 发送（自检）、开机自启、安装打包（cargo-wix / NSIS）

Stage 3 之前可以先出「无玻璃的轻量版」常驻（~50MB），玻璃版并行开发——两版共存
期间 Electron 版保持可用，随时可切回。

## 本机构建配方（踩坑实录）

本机**没有任何 MSVC**（VS Build Tools 未装），且 Git Bash 的 `usr/bin/link.exe`
会劫持链接器名。可用路线：

1. **工具链**：`rustup toolchain install stable-gnu` + `rustup default stable-gnu`
2. **真实 MinGW**：rustup 自带的 self-contained gcc 是"仅链接器"残缺版（见其
   GCC-WARNING.txt，不能编 C、缺 UCRT 导入库）——装 **MSYS2**（winget）后
   `pacman -S mingw-w64-x86_64-gcc`，把 `C:\msys64\mingw64\bin` 加进 PATH
3. **SQLite 免 C 编译**：rusqlite 不用 bundled（无 C 编译器），改为直链
   `winsqlite3.dll` 的副本——`cp C:\Windows\System32\winsqlite3.dll rust\lib\sqlite3.dll`，
   构建 `RUSTFLAGS="-L native=<项目>/rust/lib"`，运行时把 `sqlite3.dll` 放 exe 旁
   （Windows DLL 搜索：exe 目录优先）
4. **Win32 调用**：Stage 1 不用 `windows` crate（其 GNU dlltool 转换在本机不可用），
   手写 `extern "system"` 声明 + `#[link(name = "user32")]`，GNU ld 直链
   `System32\user32.dll`（加 `-L native=C:/Windows/System32`）
5. **坑**：Git Bash 里 `C:\...` 形式的路径拼进 PATH 会被 C: 的冒号切断（用 `/c/...`）；
   `"</text>"` 是 7 字符不是 8（差一错误吞掉下一个 `<text`）

## 与 Electron 版的行为对齐清单

- 通知中心轮询 1.5s、首扫标记已见不回放、连接失效自动重开
- Phone Link AUMID 分流（`YourPhoneNotifications_*`，texts[0]=应用名 [1]=发送人 [2]=内容）
- 标题未读数含全角括号、同应用取最大值、增量才报
- 目标过滤：微信/QQ/企微/钉钉 + GlassNotify 测试标记
