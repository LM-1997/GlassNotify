//! 通知弹窗：透明置顶无任务栏窗口 + 堆叠 + 5 秒自动隐藏
//! 简洁深色卡片（Stage 4 换液态玻璃面板）

use crate::notify::Notification;
use crate::win32::*;
use std::ffi::c_void;

pub const CARD_WIDTH: i32 = 320;
pub const CARD_HEIGHT: i32 = 90;
pub const CARD_MARGIN: i32 = 12;
pub const CARD_GAP: i32 = 12;
pub const SCREEN_MARGIN: i32 = 20;
pub const MAX_CARDS: usize = 5;
const AUTO_HIDE_MS: u32 = 5000;
const TIMER_ID: usize = 1;

/// 活跃弹窗的全局状态（单线程 UI，无需锁）
struct PopupState {
    hwnd: HWND,
    notification: Notification,
    start_time: std::time::Instant,
}

static mut POPUPS: Vec<PopupState> = Vec::new();
static mut FONT_TITLE: HFONT = std::ptr::null_mut();
static mut FONT_BODY: HFONT = std::ptr::null_mut();
static mut FONT_TIME: HFONT = std::ptr::null_mut();

pub fn init_fonts() {
    unsafe {
        let face = to_wide("Segoe UI");
        FONT_TITLE = CreateFontW(
            18, 0, 0, 0, FW_BOLD, 0, 0, 0,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
            CLEARTYPE_QUALITY, DEFAULT_PITCH, face.as_ptr(),
        );
        FONT_BODY = CreateFontW(
            16, 0, 0, 0, FW_NORMAL, 0, 0, 0,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
            CLEARTYPE_QUALITY, DEFAULT_PITCH, face.as_ptr(),
        );
        FONT_TIME = CreateFontW(
            13, 0, 0, 0, FW_NORMAL, 0, 0, 0,
            DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
            CLEARTYPE_QUALITY, DEFAULT_PITCH, face.as_ptr(),
        );
    }
}

fn class_name() -> Vec<u16> { to_wide("GlassNotifyPopup") }

pub fn register_class(hinstance: HINSTANCE) -> bool {
    let cn = class_name();
    let wc = WNDCLASSW {
        style: 0,
        lpfnWndProc: Some(popup_wnd_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: hinstance,
        hIcon: std::ptr::null_mut(),
        hCursor: std::ptr::null_mut(),
        hbrBackground: std::ptr::null_mut(), // 不用系统刷背景，WM_PAINT 自绘
        lpszMenuName: std::ptr::null(),
        lpszClassName: cn.as_ptr(),
    };
    unsafe { RegisterClassW(&wc) != 0 }
}

/// 添加一张通知卡片（超过上限挤掉最旧的）
pub fn show_notification(hinstance: HINSTANCE, n: Notification) {
    unsafe {
        // 超上限：销毁最旧的一张
        if POPUPS.len() >= MAX_CARDS {
            let old = POPUPS.remove(0);
            DestroyWindow(old.hwnd);
        }

        // 计算新卡片的 y 坐标（堆叠在已有卡片下方）
        let screen_h = GetSystemMetrics(SM_CYSCREEN);
        let screen_w = GetSystemMetrics(SM_CXSCREEN);
        let x = screen_w - CARD_WIDTH - SCREEN_MARGIN - CARD_MARGIN;
        let y = SCREEN_MARGIN + POPUPS.len() as i32 * (CARD_HEIGHT + CARD_GAP);

        let cn = class_name();
        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE,
            cn.as_ptr(),
            std::ptr::null(),
            WS_POPUP,
            x, y, CARD_WIDTH, CARD_HEIGHT,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            hinstance,
            std::ptr::null_mut(),
        );
        if hwnd.is_null() { return; }

        // 半透明（alpha 0-255）
        SetLayeredWindowAttributes(hwnd, 0, 230, LWA_ALPHA);

        // 圆角区域
        let rgn = CreateRoundRectRgn(0, 0, CARD_WIDTH, CARD_HEIGHT, 16, 16);
        SetWindowRgn(hwnd, rgn, TRUE);

        // 显示（不抢焦点）
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);

        // 定时器（5 秒自动隐藏）
        SetTimer(hwnd, TIMER_ID, AUTO_HIDE_MS, std::ptr::null_mut());

        POPUPS.push(PopupState {
            hwnd,
            notification: n,
            start_time: std::time::Instant::now(),
        });

        // 重绘
        InvalidateRect(hwnd, std::ptr::null(), TRUE);
        UpdateWindow(hwnd);
    }
}

/// 移除指定弹窗并重排剩余卡片。
/// 先从列表移除再 DestroyWindow（WM_DESTROY 里做幂等检查），避免双重移除 panic。
pub fn remove_popup(hwnd: HWND) {
    unsafe {
        if let Some(pos) = POPUPS.iter().position(|p| p.hwnd == hwnd) {
            POPUPS.remove(pos);
            KillTimer(hwnd, TIMER_ID);
            DestroyWindow(hwnd);
            reposition_all();
        }
    }
}

/// 重排所有弹窗位置（移除后下方卡片上移）
fn reposition_all() {
    unsafe {
        let screen_w = GetSystemMetrics(SM_CXSCREEN);
        let x = screen_w - CARD_WIDTH - SCREEN_MARGIN - CARD_MARGIN;
        for (i, p) in POPUPS.iter().enumerate() {
            let y = SCREEN_MARGIN + i as i32 * (CARD_HEIGHT + CARD_GAP);
            SetWindowPos(p.hwnd, HWND_TOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE);
            InvalidateRect(p.hwnd, std::ptr::null(), TRUE);
        }
    }
}

/// 清空所有弹窗
pub fn clear_all() {
    unsafe {
        for p in POPUPS.drain(..) {
            KillTimer(p.hwnd, TIMER_ID);
            DestroyWindow(p.hwnd);
        }
    }
}

/// 弹窗数量
pub fn count() -> usize {
    unsafe { POPUPS.len() }
}

// ---------- 窗口过程 ----------
unsafe extern "system" fn popup_wnd_proc(
    hwnd: HWND, msg: UINT, wparam: WPARAM, lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_PAINT => {
            let mut ps = PAINTSTRUCT {
                hdc: std::ptr::null_mut(),
                fErase: 0,
                rcPaint: RECT { left: 0, top: 0, right: 0, bottom: 0 },
                fRestore: 0,
                fIncUpdate: 0,
                rgbReserved: [0; 32],
            };
            let hdc = BeginPaint(hwnd, &mut ps);
            if !hdc.is_null() {
                draw_card(hwnd, hdc);
                EndPaint(hwnd, &ps);
            }
            0
        }
        WM_TIMER => {
            if wparam == TIMER_ID {
                remove_popup(hwnd);
                return 0;
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_DESTROY => {
            // 幂等：remove_popup 已提前移除时此处为空操作
            if let Some(pos) = POPUPS.iter().position(|p| p.hwnd == hwnd) {
                POPUPS.remove(pos);
                reposition_all();
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

// ---------- 绘制 ----------
unsafe fn draw_card(hwnd: HWND, hdc: HDC) {
    // 深色背景
    let bg = CreateSolidBrush(rgb(21, 23, 28)); // #15171C
    let mut rc = RECT { left: 0, top: 0, right: CARD_WIDTH, bottom: CARD_HEIGHT };
    FillRect(hdc, &rc, bg);
    DeleteObject(bg as *mut c_void);

    // 边框（微光）
    let border = CreateSolidBrush(rgb(45, 48, 58));
    rc = RECT { left: 0, top: 0, right: CARD_WIDTH, bottom: 1 };
    FillRect(hdc, &rc, border);
    rc = RECT { left: 0, top: CARD_HEIGHT - 1, right: CARD_WIDTH, bottom: CARD_HEIGHT };
    FillRect(hdc, &rc, border);
    rc = RECT { left: 0, top: 0, right: 1, bottom: CARD_HEIGHT };
    FillRect(hdc, &rc, border);
    rc = RECT { left: CARD_WIDTH - 1, top: 0, right: CARD_WIDTH, bottom: CARD_HEIGHT };
    FillRect(hdc, &rc, border);
    DeleteObject(border as *mut c_void);

    // 找到这张卡的通知数据
    let Some(popup) = POPUPS.iter().find(|p| p.hwnd == hwnd) else { return };
    let n = &popup.notification;

    // 文字透明背景
    SetBkMode(hdc, TRANSPARENT_BK);

    let pad = 14i32;

    // 应用名（小字，蓝色）
    let old_font = SelectObject(hdc, FONT_TIME as *mut c_void);
    SetTextColor(hdc, rgb(96, 165, 250)); // #60A5FA
    let app_text = to_wide(&n.app_name);
    let mut trc = RECT {
        left: pad, top: pad - 2,
        right: CARD_WIDTH - pad - 60, bottom: pad + 14,
    };
    DrawTextW(hdc, app_text.as_ptr(), -1, &mut trc, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);

    // 时间（右上角，灰色）
    SetTextColor(hdc, rgb(120, 125, 135));
    let elapsed = popup.start_time.elapsed().as_secs();
    let time_str = format!("{}:{:02}", 0, elapsed); // 简化：显示已显示秒数
    let time_wide = to_wide(&time_str);
    trc = RECT {
        left: CARD_WIDTH - pad - 50, top: pad - 2,
        right: CARD_WIDTH - pad, bottom: pad + 14,
    };
    DrawTextW(hdc, time_wide.as_ptr(), -1, &mut trc, DT_RIGHT | DT_SINGLELINE);

    // 标题（白色，粗体）
    SelectObject(hdc, FONT_TITLE as *mut c_void);
    SetTextColor(hdc, rgb(235, 238, 242));
    let title_text = to_wide(if n.title.is_empty() { &n.app_name } else { &n.title });
    trc = RECT {
        left: pad, top: pad + 16,
        right: CARD_WIDTH - pad, bottom: pad + 16 + 22,
    };
    DrawTextW(hdc, title_text.as_ptr(), -1, &mut trc, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);

    // 内容（灰色，最多两行）
    SelectObject(hdc, FONT_BODY as *mut c_void);
    SetTextColor(hdc, rgb(160, 165, 175));
    let body_text = to_wide(&n.content);
    trc = RECT {
        left: pad, top: pad + 16 + 24,
        right: CARD_WIDTH - pad, bottom: CARD_HEIGHT - pad,
    };
    DrawTextW(hdc, body_text.as_ptr(), -1, &mut trc, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_NOPREFIX);

    // 恢复字体
    SelectObject(hdc, old_font);
}
