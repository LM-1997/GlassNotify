//! 通知历史（JSONL 追加持久化，与 Electron 版同路径）

use std::fs;
use std::io::Write;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct HistoryEntry {
    pub time: i64,
    pub app_name: String,
    pub title: String,
    pub content: String,
    pub source: String,
}

fn history_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| {
        PathBuf::from(d).join("GlassNotify").join("history.jsonl")
    })
}

pub struct History {
    entries: Vec<HistoryEntry>,
    max: usize,
}

impl History {
    pub fn new() -> Self {
        Self { entries: Vec::new(), max: 500 }
    }

    pub fn add(&mut self, entry: HistoryEntry) {
        self.entries.push(entry.clone());
        if self.entries.len() > self.max {
            let start = self.entries.len() - self.max;
            self.entries.drain(0..start);
        }
        // 追加写文件
        if let Some(path) = history_path() {
            let _ = fs::create_dir_all(path.parent().unwrap());
            let line = format!(
                "{{\"id\":{},\"time\":{},\"appName\":\"{}\",\"title\":\"{}\",\"content\":\"{}\",\"source\":\"{}\"}}",
                self.entries.len(),
                entry.time,
                escape(&entry.app_name),
                escape(&entry.title),
                escape(&entry.content),
                entry.source
            );
            if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(f, "{}", line);
            }
        }
    }

    pub fn recent(&self, limit: usize) -> Vec<HistoryEntry> {
        if self.entries.len() <= limit {
            self.entries.clone()
        } else {
            self.entries[self.entries.len() - limit..].to_vec()
        }
    }
}

fn escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', "\\r")
}
