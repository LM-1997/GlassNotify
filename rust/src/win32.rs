//! Win32 FFI 声明（user32 / shell32 / gdi32）
//! Stage 2 不用 windows crate（GNU dlltool 兼容问题），手写全部导入

#![allow(non_snake_case)]
#![allow(non_camel_case_types)]
#![allow(dead_code)]

use std::ffi::c_void;

// ---------- 基础类型 ----------
pub type HWND = *mut c_void;
pub type HINSTANCE = *mut c_void;
pub type HICON = *mut c_void;
pub type HBRUSH = *mut c_void;
pub type HFONT = *mut c_void;
pub type HDC = *mut c_void;
pub type HMENU = *mut c_void;
pub type HRGN = *mut c_void;
pub type HBITMAP = *mut c_void;
pub type LPARAM = isize;
pub type WPARAM = usize;
pub type LRESULT = isize;
pub type ATOM = u16;
pub type DWORD = u32;
pub type UINT = u32;
pub type BOOL = i32;
pub type COLORREF = u32;

pub const TRUE: BOOL = 1;
pub const FALSE: BOOL = 0;

// ---------- 常量 ----------
pub const WM_DESTROY: UINT = 0x0002;
pub const WM_CLOSE: UINT = 0x0010;
pub const WM_PAINT: UINT = 0x000F;
pub const WM_TIMER: UINT = 0x0113;
pub const WM_COMMAND: UINT = 0x0111;
pub const WM_APP: UINT = 0x8000;
pub const WM_CONTEXTMENU: UINT = 0x007B;
pub const WM_USER: UINT = 0x0400;

// 托盘回调消息
pub const WM_TRAYICON: UINT = WM_USER + 1;
// 后台线程通知主线程有新通知
pub const WM_NEW_NOTIFICATION: UINT = WM_APP + 1;

// NIM_*
pub const NIM_ADD: DWORD = 0;
pub const NIM_MODIFY: DWORD = 1;
pub const NIM_DELETE: DWORD = 2;
pub const NIM_SETVERSION: DWORD = 4;

// NIF_*
pub const NIF_MESSAGE: DWORD = 0x01;
pub const NIF_ICON: DWORD = 0x02;
pub const NIF_TIP: DWORD = 0x04;
pub const NIF_INFO: DWORD = 0x10;

// 鼠标消息（托盘）
pub const WM_LBUTTONDBLCLK: UINT = 0x0203;
pub const WM_RBUTTONUP: UINT = 0x0205;
pub const WM_LBUTTONUP: UINT = 0x0202;

// 窗口样式
pub const WS_POPUP: u32 = 0x80000000;
pub const WS_VISIBLE: u32 = 0x10000000;
pub const WS_EX_TOPMOST: u32 = 0x00000008;
pub const WS_EX_TOOLWINDOW: u32 = 0x00000080;
pub const WS_EX_LAYERED: u32 = 0x00080000;
pub const WS_EX_NOACTIVATE: u32 = 0x08000000;
pub const WS_EX_TRANSPARENT: u32 = 0x00000020;

// ShowWindow
pub const SW_HIDE: i32 = 0;
pub const SW_SHOWNOACTIVATE: i32 = 4;

// SetWindowPos
pub const SWP_NOSIZE: u32 = 0x0001;
pub const SWP_NOMOVE: u32 = 0x0002;
pub const SWP_NOACTIVATE: u32 = 0x0010;
pub const HWND_TOPMOST: HWND = -1isize as HWND;

// GetSystemMetrics
pub const SM_CXSCREEN: i32 = 0;
pub const SM_CYSCREEN: i32 = 1;

// DrawTextW 格式
pub const DT_LEFT: u32 = 0x00;
pub const DT_TOP: u32 = 0x00;
pub const DT_RIGHT: u32 = 0x02;
pub const DT_SINGLELINE: u32 = 0x20;
pub const DT_END_ELLIPSIS: u32 = 0x4000;
pub const DT_WORDBREAK: u32 = 0x10;
pub const DT_NOPREFIX: u32 = 0x800;

// Layered window
pub const LWA_ALPHA: u32 = 0x02;

// 菜单
pub const MF_STRING: u32 = 0x00;
pub const MF_SEPARATOR: u32 = 0x800;
pub const MF_CHECKED: u32 = 0x08;
pub const TPM_RIGHTBUTTON: u32 = 0x0002;
pub const TPM_BOTTOMALIGN: u32 = 0x0020;
pub const TPM_RETURNCMD: u32 = 0x0100;

// CreateFontW
pub const FW_BOLD: i32 = 700;
pub const FW_NORMAL: i32 = 400;
pub const DEFAULT_CHARSET: i32 = 1;
pub const OUT_DEFAULT_PRECIS: u32 = 0;
pub const CLIP_DEFAULT_PRECIS: u32 = 0;
pub const DEFAULT_QUALITY: i32 = 0;
pub const DEFAULT_PITCH: u32 = 0;
pub const CLEARTYPE_QUALITY: i32 = 5;

// 消息结构
#[repr(C)]
pub struct MSG {
    pub hwnd: HWND,
    pub message: UINT,
    pub wParam: WPARAM,
    pub lParam: LPARAM,
    pub time: DWORD,
    pub pt_x: i32,
    pub pt_y: i32,
}

#[repr(C)]
pub struct POINT {
    pub x: i32,
    pub y: i32,
}

#[repr(C)]
pub struct RECT {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[repr(C)]
pub struct PAINTSTRUCT {
    pub hdc: HDC,
    pub fErase: BOOL,
    pub rcPaint: RECT,
    pub fRestore: BOOL,
    pub fIncUpdate: BOOL,
    pub rgbReserved: [u8; 32],
}

#[repr(C)]
pub struct WNDCLASSW {
    pub style: u32,
    pub lpfnWndProc: Option<unsafe extern "system" fn(HWND, UINT, WPARAM, LPARAM) -> LRESULT>,
    pub cbClsExtra: i32,
    pub cbWndExtra: i32,
    pub hInstance: HINSTANCE,
    pub hIcon: HICON,
    pub hCursor: *mut c_void,
    pub hbrBackground: HBRUSH,
    pub lpszMenuName: *const u16,
    pub lpszClassName: *const u16,
}

// NOTIFYICONDATAW（截取到需要的字段，用完整大小）
#[repr(C)]
pub struct NOTIFYICONDATAW {
    pub cbSize: DWORD,
    pub hWnd: HWND,
    pub uID: UINT,
    pub uFlags: DWORD,
    pub uCallbackMessage: UINT,
    pub hIcon: HICON,
    pub szTip: [u16; 128],
    pub dwState: DWORD,
    pub dwStateMask: DWORD,
    pub szInfo: [u16; 256],
    pub uVersion: UINT,
    pub szInfoTitle: [u16; 64],
    pub dwInfoFlags: DWORD,
    // 后面的字段不用，但需要正确的总大小
    pub guidItem: [u8; 16],
    pub hBalloonIcon: HICON,
}

pub const NOTIFYICONDATAW_SIZE: usize = std::mem::size_of::<NOTIFYICONDATAW>();

// ---------- user32 ----------
#[link(name = "user32")]
extern "system" {
    pub fn RegisterClassW(lpWndClass: *const WNDCLASSW) -> ATOM;
    pub fn CreateWindowExW(
        dwExStyle: u32, lpClassName: *const u16, lpWindowName: *const u16,
        dwStyle: u32, x: i32, y: i32, nWidth: i32, nHeight: i32,
        hWndParent: HWND, hMenu: HMENU, hInstance: HINSTANCE, lpParam: *mut c_void,
    ) -> HWND;
    pub fn DefWindowProcW(hWnd: HWND, Msg: UINT, wParam: WPARAM, lParam: LPARAM) -> LRESULT;
    pub fn DestroyWindow(hWnd: HWND) -> BOOL;
    pub fn ShowWindow(hWnd: HWND, nCmdShow: i32) -> BOOL;
    pub fn GetMessageW(lpMsg: *mut MSG, hWnd: HWND, wMsgFilterMin: UINT, wMsgFilterMax: UINT) -> i32;
    pub fn PeekMessageW(lpMsg: *mut MSG, hWnd: HWND, wMsgFilterMin: UINT, wMsgFilterMax: UINT, wRemoveMsg: UINT) -> BOOL;
    pub fn DispatchMessageW(lpMsg: *const MSG) -> LRESULT;
    pub fn PostMessageW(hWnd: HWND, Msg: UINT, wParam: WPARAM, lParam: LPARAM) -> BOOL;
    pub fn PostQuitMessage(nExitCode: i32);
    pub fn SetTimer(hWnd: HWND, nIDEvent: usize_ptr, uElapse: UINT, lpTimerFunc: *mut c_void) -> usize_ptr;
    pub fn KillTimer(hWnd: HWND, nIDEvent: usize_ptr) -> BOOL;
    pub fn BeginPaint(hWnd: HWND, lpPaint: *mut PAINTSTRUCT) -> HDC;
    pub fn EndPaint(hWnd: HWND, lpPaint: *const PAINTSTRUCT) -> BOOL;
    pub fn DrawTextW(hdc: HDC, lpchText: *const u16, cchText: i32, lprc: *mut RECT, format: u32) -> i32;
    pub fn SetWindowPos(hWnd: HWND, hWndInsertAfter: HWND, x: i32, y: i32, cx: i32, cy: i32, uFlags: u32) -> BOOL;
    pub fn GetSystemMetrics(nIndex: i32) -> i32;
    pub fn SetLayeredWindowAttributes(hWnd: HWND, crKey: COLORREF, bAlpha: u8, dwFlags: u32) -> BOOL;
    pub fn GetWindowRect(hWnd: HWND, lpRect: *mut RECT) -> BOOL;
    pub fn FillRect(hdc: HDC, lprc: *const RECT, hbr: HBRUSH) -> i32;
    pub fn SetWindowRgn(hWnd: HWND, hRgn: HRGN, bRedraw: BOOL) -> i32;
    pub fn CreatePopupMenu() -> HMENU;
    pub fn AppendMenuW(hMenu: HMENU, uFlags: u32, uIDNewItem: usize_ptr, lpNewItem: *const u16) -> BOOL;
    pub fn TrackPopupMenu(hMenu: HMENU, uFlags: u32, x: i32, y: i32, nReserved: i32, hWnd: HWND, prcRect: *mut RECT) -> BOOL;
    pub fn DestroyMenu(hMenu: HMENU) -> BOOL;
    pub fn GetCursorPos(lpPoint: *mut POINT) -> BOOL;
    pub fn SetForegroundWindow(hWnd: HWND) -> BOOL;
    pub fn GetDC(hWnd: HWND) -> HDC;
    pub fn ReleaseDC(hWnd: HWND, hdc: HDC) -> i32;
    pub fn InvalidateRect(hWnd: HWND, lpRect: *const RECT, bErase: BOOL) -> BOOL;
    pub fn UpdateWindow(hWnd: HWND) -> BOOL;
    pub fn SetWindowTextW(hWnd: HWND, lpString: *const u16) -> BOOL;
    pub fn EnumWindows(lpEnumFunc: Option<unsafe extern "system" fn(HWND, LPARAM) -> BOOL>, lParam: LPARAM) -> BOOL;
    pub fn GetWindowTextW(hWnd: HWND, lpString: *mut u16, nMaxCount: i32) -> i32;
    pub fn IsWindowVisible(hWnd: HWND) -> BOOL;
    pub fn CreateIconIndirect(piconinfo: *mut ICONINFO) -> HICON;
    pub fn DestroyIcon(hIcon: HICON) -> BOOL;
    pub fn LoadIconW(hInstance: HINSTANCE, lpIconName: *const u16) -> HICON;
}

// usize_ptr 兼容（Win32 的 UINT_PTR / ULONG_PTR 在 64 位是 u64）
pub type usize_ptr = usize;

// ---------- gdi32 ----------
#[link(name = "gdi32")]
extern "system" {
    pub fn CreateFontW(
        nHeight: i32, nWidth: i32, nEscapement: i32, nOrientation: i32,
        fnWeight: i32, fdwItalic: u32, fdwUnderline: u32, fdwStrikeOut: u32,
        fdwCharSet: i32, fdwOutputPrecision: u32, fdwClipPrecision: u32,
        fdwQuality: i32, fdwPitchAndFamily: u32, lpFaceName: *const u16,
    ) -> HFONT;
    pub fn DeleteObject(hObject: *mut c_void) -> BOOL;
    pub fn SelectObject(hdc: HDC, h: *mut c_void) -> *mut c_void;
    pub fn CreateSolidBrush(color: COLORREF) -> HBRUSH;
    pub fn CreateRoundRectRgn(x1: i32, y1: i32, x2: i32, y2: i32, x3: i32, y3: i32) -> HRGN;
    pub fn SetTextColor(hdc: HDC, color: COLORREF) -> COLORREF;
    pub fn SetBkMode(hdc: HDC, mode: i32) -> i32;
    pub fn CreateBitmap(nWidth: i32, nHeight: i32, cPlanes: u32, cBitsPerPel: u32, lpvBits: *const c_void) -> HBITMAP;
    pub fn CreateMaskBitmap(nWidth: i32, nHeight: i32) -> HBITMAP;
}

pub const TRANSPARENT_BK: i32 = 1;

// ---------- shell32 ----------
#[link(name = "shell32")]
extern "system" {
    pub fn Shell_NotifyIconW(dwMessage: DWORD, lpData: *mut NOTIFYICONDATAW) -> BOOL;
}

// ---------- ICONINFO ----------
#[repr(C)]
pub struct ICONINFO {
    pub fIcon: BOOL,
    pub xHotspot: u32,
    pub yHotspot: u32,
    pub hbmMask: HBITMAP,
    pub hbmColor: HBITMAP,
}

// ---------- 辅助 ----------
pub fn to_wide(s: &str) -> Vec<u16> {
    let mut v: Vec<u16> = s.encode_utf16().collect();
    v.push(0);
    v
}

pub fn from_wide(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

pub fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
    (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
}
