//! 琉璃通知 Rust 移植 Stage 1：核心信号源验证
//!
//! 轮询通知中心数据库（1.5s）与微信/企微窗口标题（1s），
//! 把捕获到的通知打印到 stdout。UI/玻璃面板在后续阶段接入。
//!
//! 用法：cargo run --release

mod db;
mod notify;
mod title;

use std::time::{Duration, Instant};

fn main() {
    println!("琉璃通知 Rust core v0.1.0（Stage 1：信号源验证）");
    let mut watcher = db::DbWatcher::new();
    let mut titles = title::TitleWatcher::new();
    let mut last_db = Instant::now();
    let mut last_title = Instant::now();
    let mut notifications: Vec<notify::Notification> = Vec::new();
    let mut title_events: Vec<(String, u32)> = Vec::new();

    loop {
        if last_db.elapsed() >= Duration::from_millis(1500) {
            last_db = Instant::now();
            notifications.clear();
            watcher.poll(&mut notifications);
            for n in &notifications {
                let time = format_time(n.timestamp);
                println!(
                    "[{}] {} | {} | {} | 来源 {:?}",
                    time, n.app_name, n.title, n.content, n.source
                );
            }
        }
        if last_title.elapsed() >= Duration::from_millis(1000) {
            last_title = Instant::now();
            title_events.clear();
            titles.poll(&mut title_events);
            for (app, n) in &title_events {
                println!("[{}] {} | 收到 {} 条新消息（标题未读数）", format_time(now_ms()), app, n);
            }
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn format_time(ms: i64) -> String {
    // 本地时间 HH:MM:SS（简化：用系统本地时区偏移不做，直接 UTC+8 硬编码不妥；
    // Stage 1 用 chrono 之前的简化实现：直接取秒拼 UTC，验证用途足够）
    let secs = ms / 1000;
    let h = (secs / 3600) % 24;
    let m = (secs / 60) % 60;
    let s = secs % 60;
    format!("{:02}:{:02}:{:02}", h, m, s)
}
