//! 通知数据结构与目标应用过滤（与 Electron 版 notificationDbWatcher 对齐）

#[derive(Debug, Clone)]
pub struct Notification {
    pub id: i64,
    pub app_name: String,
    pub app_id: String,
    pub title: String,
    pub content: String,
    /// Unix 毫秒
    pub timestamp: i64,
    pub source: Source,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Source {
    /// 本机应用通知（QQ/钉钉等）
    Windows,
    /// Phone Link 从手机镜像（微信/企微）
    PhoneLink,
}

/// AUMID → 应用显示名
pub fn app_display_name(aumid: &str) -> String {
    if aumid.contains("企业微信") || aumid.contains("WeCom") || aumid.contains("WeChatWork") {
        return "企业微信".into();
    }
    if aumid.contains("微信") || aumid.contains("WeChat") || aumid.contains("Weixin") {
        return "微信".into();
    }
    if aumid.contains("钉钉") || aumid.to_lowercase().contains("dingtalk") {
        return "钉钉".into();
    }
    if aumid == "QQ" {
        return "QQ".into();
    }
    if aumid.starts_with("LM.GlassNotify") {
        return "GlassNotify".into();
    }
    // MSIX AUMID 形如 PackageFamilyName!AppId，Win32 形如路径或短名
    let tail = aumid.split('!').next_back().unwrap_or(aumid);
    let base = tail.rsplit(['\\', '/']).next().unwrap_or(tail);
    base.trim_end_matches(".exe").to_string()
}

/// 目标过滤：仅四大 IM（scope=im 语义）
pub fn is_target_app(aumid: &str, title: &str) -> bool {
    if title.starts_with("GlassNotify") {
        return true;
    }
    aumid.contains("企业微信")
        || aumid.contains("WeCom")
        || aumid.contains("WeChatWork")
        || aumid.contains("微信")
        || aumid.contains("WeChat")
        || aumid.contains("Weixin")
        || aumid.contains("钉钉")
        || aumid.to_lowercase().contains("dingtalk")
        || aumid == "QQ"
}

/// Phone Link 镜像通知的 AUMID 前缀
pub fn phone_link_package(aumid: &str) -> Option<&str> {
    let (head, pkg) = aumid.split_once("!YourPhoneNotifications_")?;
    if head.starts_with("Microsoft.YourPhone_") {
        Some(pkg)
    } else {
        None
    }
}

/// 从 toast XML 提取文本元素（无正则依赖的轻量解析）
pub fn extract_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find('<') {
        rest = &rest[start..];
        if let Some(tag_end) = rest.find('>') {
            let tag = &rest[1..tag_end];
            rest = &rest[tag_end + 1..];
            if tag.starts_with("text") && !tag.starts_with("</") {
                if let Some(close) = rest.find("</text>") {
                    let text = decode_entities(&rest[..close]).trim().to_string();
                    if !text.is_empty() {
                        out.push(text);
                    }
                    // "</text>" 长度 7
                    rest = &rest[close + 7..];
                }
            }
        } else {
            break;
        }
    }
    out
}

fn decode_entities(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// FILETIME（1601 起 100ns）→ Unix 毫秒
pub fn filetime_to_ms(ft: i64) -> i64 {
    ft / 10_000 - 11_644_473_600_000
}
