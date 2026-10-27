//! 微信/企业微信主窗口标题未读数监视（Win32 EnumWindows）
//! 与 C# --watch-titles 同一方案：标题形如「微信(3)」，增量时发信号
//!
//! Stage 1 不引入 windows crate（其 GNU 工具链 dlltool 依赖在本机不可用），
//! 直接手写三个 user32 导入并经 GNU ld 直链 System32\user32.dll。

type EnumWindowsProc = unsafe extern "system" fn(hwnd: isize, lparam: isize) -> i32;

#[link(name = "user32")]
extern "system" {
    fn EnumWindows(proc: EnumWindowsProc, lparam: isize) -> i32;
    fn GetWindowTextW(hwnd: isize, buf: *mut u16, max: i32) -> i32;
    fn IsWindowVisible(hwnd: isize) -> i32;
}

struct ScanState {
    titles: Vec<String>,
}

unsafe extern "system" fn enum_proc(hwnd: isize, lparam: isize) -> i32 {
    let state = &mut *(lparam as *mut ScanState);
    if IsWindowVisible(hwnd) != 0 {
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), 256);
        if len > 0 {
            let s = String::from_utf16_lossy(&buf[..len as usize]);
            if s.starts_with("微信")
                || s.starts_with("WeChat")
                || s.starts_with("Weixin")
                || s.starts_with("企业微信")
                || s.starts_with("WeCom")
                || s.starts_with("WXWork")
            {
                state.titles.push(s);
            }
        }
    }
    1
}

fn parse_unread(title: &str) -> u32 {
    let t = title.trim_end();
    for (open, close) in [('(', ')'), ('（', '）')] {
        if let Some(pos) = t.rfind(open) {
            let inner = &t[pos + open.len_utf8()..];
            if let Some(end) = inner.find(close) {
                if let Ok(n) = inner[..end].trim().parse::<u32>() {
                    return n;
                }
            }
        }
    }
    0
}

pub struct TitleWatcher {
    last: std::collections::HashMap<String, u32>,
}

impl TitleWatcher {
    pub fn new() -> Self {
        Self { last: std::collections::HashMap::new() }
    }

    /// 扫描一次，返回 (应用名, 未读数) 增量事件
    pub fn poll(&mut self, out: &mut Vec<(String, u32)>) {
        let mut state = ScanState { titles: Vec::new() };
        unsafe {
            let _ = EnumWindows(enum_proc, &mut state as *mut ScanState as isize);
        }
        // 同应用取最大未读数
        let mut current: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
        for t in &state.titles {
            let app = if t.starts_with("企业微信") || t.starts_with("WeCom") || t.starts_with("WXWork")
            {
                "企业微信"
            } else {
                "微信"
            };
            let n = parse_unread(t);
            let e = current.entry(app.to_string()).or_insert(0);
            *e = (*e).max(n);
        }
        for (app, n) in &current {
            let last = self.last.get(app).copied().unwrap_or(0);
            if *n > last {
                out.push((app.clone(), *n));
            }
        }
        self.last = current;
    }
}
