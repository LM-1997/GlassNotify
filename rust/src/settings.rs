//! 设置持久化（JSON，与 Electron 版同路径 userData）

use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct Settings {
    pub position: String,       // "top-right" | "bottom-right"
    pub scope: String,          // "im" | "all"
    pub sound_enabled: bool,
    pub sound_volume: f64,
    pub auto_start: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            position: "top-right".into(),
            scope: "im".into(),
            sound_enabled: true,
            sound_volume: 0.6,
            auto_start: false,
        }
    }
}

fn settings_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| {
        PathBuf::from(d).join("GlassNotify").join("settings.json")
    })
}

impl Settings {
    pub fn load() -> Self {
        let mut s = Self::default();
        let Some(path) = settings_path() else { return s };
        let Ok(raw) = fs::read_to_string(path) else { return s };
        // 极简 JSON 解析（不引入 serde，Stage 2 够用）
        if let Some(v) = json_str(&raw, "position") { s.position = v; }
        if let Some(v) = json_str(&raw, "scope") { s.scope = v; }
        if let Some(v) = json_bool(&raw, "soundEnabled") { s.sound_enabled = v; }
        if let Some(v) = json_f64(&raw, "soundVolume") { s.sound_volume = v; }
        if let Some(v) = json_bool(&raw, "autoStart") { s.auto_start = v; }
        s
    }

    pub fn save(&self) {
        let Some(path) = settings_path() else { return };
        let _ = fs::create_dir_all(path.parent().unwrap());
        let json = format!(
            "{{\n  \"position\": \"{}\",\n  \"scope\": \"{}\",\n  \"soundEnabled\": {},\n  \"soundVolume\": {},\n  \"autoStart\": {}\n}}",
            self.position, self.scope, self.sound_enabled, self.sound_volume, self.auto_start
        );
        let _ = fs::write(path, json);
    }
}

// 极简 JSON 字段提取（避免 serde 依赖）
fn json_str(raw: &str, key: &str) -> Option<String> {
    let pat = format!("\"{}\"", key);
    let pos = raw.find(&pat)?;
    let rest = &raw[pos + pat.len()..];
    let colon = rest.find(':')?;
    let rest = &rest[colon + 1..];
    let start = rest.find('"')?;
    let rest = &rest[start + 1..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn json_bool(raw: &str, key: &str) -> Option<bool> {
    let pat = format!("\"{}\"", key);
    let pos = raw.find(&pat)?;
    let rest = &raw[pos + pat.len()..];
    let colon = rest.find(':')?;
    let rest = rest[colon + 1..].trim();
    if rest.starts_with("true") { Some(true) } else { Some(false) }
}

fn json_f64(raw: &str, key: &str) -> Option<f64> {
    let pat = format!("\"{}\"", key);
    let pos = raw.find(&pat)?;
    let rest = &raw[pos + pat.len()..];
    let colon = rest.find(':')?;
    let rest = rest[colon + 1..].trim();
    let end = rest.find(|c: char| !c.is_ascii_digit() && c != '.' && c != '-').unwrap_or(rest.len());
    rest[..end].parse().ok()
}
