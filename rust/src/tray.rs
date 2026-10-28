//! 托盘图标 + 右键菜单
//! Shell_NotifyIconW + CreatePopupMenu，全部手写 FFI

use crate::win32::*;
use std::ffi::c_void;

pub const TRAY_ID: UINT = 1;
pub const MENU_QUIT: usize = 1;
pub const MENU_TEST: usize = 2;

pub struct Tray {
    pub hwnd: HWND,
    pub icon: HICON,
}

impl Tray {
    pub fn new(hwnd: HWND, icon: HICON) -> Self {
        Self { hwnd, icon }
    }

    pub fn add(&self) -> bool {
        let mut tip = [0u16; 128];
        let tip_str = to_wide("琉璃通知 GlassNotify");
        tip[..tip_str.len().min(127)].copy_from_slice(&tip_str[..tip_str.len().min(127)]);

        let mut nid = NOTIFYICONDATAW {
            cbSize: NOTIFYICONDATAW_SIZE as u32,
            hWnd: self.hwnd,
            uID: TRAY_ID,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
            uCallbackMessage: WM_TRAYICON,
            hIcon: self.icon,
            szTip: tip,
            dwState: 0,
            dwStateMask: 0,
            szInfo: [0; 256],
            uVersion: 0,
            szInfoTitle: [0; 64],
            dwInfoFlags: 0,
            guidItem: [0; 16],
            hBalloonIcon: std::ptr::null_mut(),
        };
        unsafe { Shell_NotifyIconW(NIM_ADD, &mut nid) != 0 }
    }

    pub fn remove(&self) {
        let mut nid = NOTIFYICONDATAW {
            cbSize: NOTIFYICONDATAW_SIZE as u32,
            hWnd: self.hwnd,
            uID: TRAY_ID,
            uFlags: 0,
            uCallbackMessage: 0,
            hIcon: std::ptr::null_mut(),
            szTip: [0; 128],
            dwState: 0,
            dwStateMask: 0,
            szInfo: [0; 256],
            uVersion: 0,
            szInfoTitle: [0; 64],
            dwInfoFlags: 0,
            guidItem: [0; 16],
            hBalloonIcon: std::ptr::null_mut(),
        };
        unsafe { Shell_NotifyIconW(NIM_DELETE, &mut nid) };
    }

    /// 显示右键菜单，返回选中的命令 ID（0=取消）
    pub fn show_menu(&self) -> usize {
        unsafe {
            let menu = CreatePopupMenu();
            if menu.is_null() { return 0; }

            let test = to_wide("发送测试通知");
            AppendMenuW(menu, MF_STRING, MENU_TEST, test.as_ptr());
            let sep = to_wide("-");
            AppendMenuW(menu, MF_SEPARATOR, 0, sep.as_ptr());
            let quit = to_wide("退出");
            AppendMenuW(menu, MF_STRING, MENU_QUIT, quit.as_ptr());

            let mut pt = POINT { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            SetForegroundWindow(self.hwnd);

            let cmd = TrackPopupMenu(
                menu,
                TPM_RIGHTBUTTON | TPM_RETURNCMD,
                pt.x, pt.y, 0, self.hwnd,
                std::ptr::null_mut(),
            ) as usize;
            DestroyMenu(menu);
            cmd
        }
    }
}

/// 创建一个简单的程序化图标（蓝色圆角方块 + 白色圆点）
pub fn create_app_icon() -> HICON {
    unsafe {
        let size = 32;
        // 32x32 ARGB 像素数据
        let mut pixels = vec![0u32; size * size];
        let cx = (size as f32 - 1.0) / 2.0;
        let cy = cx;
        let radius = 7.0f32;
        let half = (size as f32 - 1.0) / 2.0;

        for y in 0..size {
            for x in 0..size {
                let fx = x as f32;
                let fy = y as f32;
                // 圆角方块
                let dx = (fx - cx).abs() - (half - radius);
                let dy = (fy - cy).abs() - (half - radius);
                let dist = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt();
                if dist <= radius {
                    // 蓝色底
                    pixels[y * size + x] = 0xFF_46_82_F6; // BGRA: blue=0x46, green=0x82, red=0xF6? 不对
                    // Windows 是 BGRA：B=0x46, G=0x82, R=0xF6 → 这是 #F68246 橙色
                    // 要 #3B82F6 (蓝) → B=0xF6, G=0x82, R=0x3B
                    pixels[y * size + x] = 0xFF_F6_82_3B; // BGRA: B=F6, G=82, R=3B → #3B82F6 ✓
                }
                // 中心白色圆点
                let dot_r = 6.0f32;
                let ddx = fx - cx;
                let ddy = fy - cy;
                if ddx * ddx + ddy * ddy <= dot_r * dot_r {
                    pixels[y * size + x] = 0xFF_FF_FF_FF; // 白色
                }
            }
        }

        // 创建彩色位图
        let color_bmp = CreateBitmap(size as i32, size as i32, 1, 32, pixels.as_ptr() as *const c_void);

        // 创建掩码位图（全 0 = 全部显示）
        let mask = vec![0u32; size * size];
        let mask_bmp = CreateBitmap(size as i32, size as i32, 1, 1, mask.as_ptr() as *const c_void);

        let mut icon_info = ICONINFO {
            fIcon: TRUE,
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: mask_bmp,
            hbmColor: color_bmp,
        };
        let icon = CreateIconIndirect(&mut icon_info);

        // 清理临时位图（CreateIconIndirect 会复制）
        if !color_bmp.is_null() { DeleteObject(color_bmp); }
        if !mask_bmp.is_null() { DeleteObject(mask_bmp); }

        icon
    }
}
