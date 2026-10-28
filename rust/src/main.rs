//! 琉璃通知 Rust 版 Stage 2：托盘常驻 + 弹窗通知 + 设置 + 历史
//! 无控制台窗口，双线程架构（UI 消息循环 + 后台轮询）

#![windows_subsystem = "windows"] // 不弹控制台

mod db;
mod history;
mod notify;
mod popup;
mod settings;
mod title;
mod tray;
mod win32;

use std::sync::mpsc;
use std::time::{Duration, Instant};
use win32::*;

/// 后台线程发给主线程的消息
enum BgMsg {
    Notification(notify::Notification),
    TitleEvent(String, u32),
}

fn main() {
    // 初始化
    let settings = settings::Settings::load();
    let mut history = history::History::new();
    popup::init_fonts();

    // 创建隐藏宿主窗口（承载托盘 + 消息循环）
    let hinstance: HINSTANCE = std::ptr::null_mut(); // 当前进程
    let class_name = to_wide("GlassNotifyHost");

    let wc = WNDCLASSW {
        style: 0,
        lpfnWndProc: Some(host_wnd_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: hinstance,
        hIcon: std::ptr::null_mut(),
        hCursor: std::ptr::null_mut(),
        hbrBackground: std::ptr::null_mut(),
        lpszMenuName: std::ptr::null(),
        lpszClassName: class_name.as_ptr(),
    };
    unsafe {
        RegisterClassW(&wc);
    }

    let host_hwnd = unsafe {
        CreateWindowExW(
            0, class_name.as_ptr(), std::ptr::null(),
            0, // 不可见
            0, 0, 0, 0,
            std::ptr::null_mut(), std::ptr::null_mut(), hinstance,
            std::ptr::null_mut(),
        )
    };

    // 注册弹窗类
    popup::register_class(hinstance);

    // 创建托盘
    let icon = tray::create_app_icon();
    let tray_icon = tray::Tray::new(host_hwnd, icon);
    tray_icon.add();

    // 通道：后台线程 → 主线程
    let (tx, rx) = mpsc::channel::<BgMsg>();

    // ---------- 后台线程：轮询通知源 ----------
    let _bg = std::thread::spawn(move || {
        let mut watcher = db::DbWatcher::new();
        let mut titles = title::TitleWatcher::new();
        let mut last_db = Instant::now();
        let mut last_title = Instant::now();
        let mut notifications: Vec<notify::Notification> = Vec::new();
        let mut title_events: Vec<(String, u32)> = Vec::new();

        loop {
            if last_db.elapsed() >= Duration::from_millis(1500) {
                last_db = Instant::now();
                let mut notifications: Vec<notify::Notification> = Vec::new();
                watcher.poll(&mut notifications);
                for n in notifications {
                    let _ = tx.send(BgMsg::Notification(n));
                }
            }
            if last_title.elapsed() >= Duration::from_millis(1000) {
                last_title = Instant::now();
                let mut title_events: Vec<(String, u32)> = Vec::new();
                titles.poll(&mut title_events);
                for (app, count) in title_events {
                    let _ = tx.send(BgMsg::TitleEvent(app, count));
                }
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    });

    // ---------- 主线程：Win32 消息循环 ----------
    let mut msg: MSG = unsafe { std::mem::zeroed() };
    let mut running = true;

    while running {
        // 处理 Win32 消息（非阻塞）
        unsafe {
            loop {
                let has = PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, 1); // PM_REMOVE
                if has == 0 { break; }
                if msg.message == 0x0012 { // WM_QUIT
                    running = false;
                    break;
                }
                DispatchMessageW(&msg);
            }
        }

        // 处理后台通知（非阻塞）
        while let Ok(bg_msg) = rx.try_recv() {
            match bg_msg {
                BgMsg::Notification(n) => {
                    history.add(history::HistoryEntry {
                        time: n.timestamp,
                        app_name: n.app_name.clone(),
                        title: n.title.clone(),
                        content: n.content.clone(),
                        source: format!("{:?}", n.source),
                    });
                    popup::show_notification(hinstance, n);
                }
                BgMsg::TitleEvent(app, count) => {
                    let n = notify::Notification {
                        id: 0,
                        app_name: app.clone(),
                        app_id: format!("title:{}", app),
                        title: app,
                        content: format!("收到 {} 条新消息", count),
                        timestamp: std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis() as i64)
                            .unwrap_or(0),
                        source: notify::Source::Windows,
                    };
                    history.add(history::HistoryEntry {
                        time: n.timestamp,
                        app_name: n.app_name.clone(),
                        title: n.title.clone(),
                        content: n.content.clone(),
                        source: "title".into(),
                    });
                    popup::show_notification(hinstance, n);
                }
            }
        }

        // 避免忙等
        std::thread::sleep(Duration::from_millis(50));
    }

    // 清理
    popup::clear_all();
    tray_icon.remove();
    unsafe {
        if !icon.is_null() { DestroyIcon(icon); }
    }
}

// ---------- 宿主窗口过程（处理托盘消息）----------
unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND, msg: UINT, wparam: WPARAM, lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_TRAYICON => {
            let mouse_msg = (lparam & 0xFFFF) as u32;
            match mouse_msg {
                WM_RBUTTONUP => {
                    // 右键：显示菜单
                    let icon = tray::create_app_icon();
                    let t = tray::Tray::new(hwnd, icon);
                    let cmd = t.show_menu();
                    if !icon.is_null() { DestroyIcon(icon); }
                    match cmd {
                        tray::MENU_QUIT => {
                            PostQuitMessage(0);
                        }
                        tray::MENU_TEST => {
                            // 发送测试通知（调用 C# 辅助进程）
                            let exe = std::env::var("LOCALAPPDATA")
                                .map(|d| format!("{}\\Programs\\GlassNotify\\resources\\listener\\NotificationListener.exe", d))
                                .unwrap_or_default();
                            let _ = std::process::Command::new(exe).arg("--send-test").spawn();
                        }
                        _ => {}
                    }
                    0
                }
                WM_LBUTTONDBLCLK => {
                    // 双击：暂无操作（Stage 3 加设置窗口）
                    0
                }
                _ => 0,
            }
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}
