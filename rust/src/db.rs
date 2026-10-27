//! Windows 通知中心数据库（wpndatabase.db）直读
//! 与 Electron 版 notificationDbWatcher.ts 同一方案：只读并发直连 WAL，全量扫描 + 内存 diff

use crate::notify::{
    app_display_name, extract_texts, filetime_to_ms, is_target_app, Notification, Source,
};
use rusqlite::Connection;
use std::collections::HashSet;
use std::path::PathBuf;

type RawRow = (i64, i64, i64, Vec<u8>);
type Handler = (i64, String);

pub struct DbWatcher {
    conn: Option<Connection>,
    seen: HashSet<i64>,
    first_scan: bool,
}

impl DbWatcher {
    pub fn new() -> Self {
        Self { conn: None, seen: HashSet::new(), first_scan: true }
    }

    fn db_path() -> Option<PathBuf> {
        std::env::var_os("LOCALAPPDATA").map(|d| {
            PathBuf::from(d)
                .join("Microsoft")
                .join("Windows")
                .join("Notifications")
                .join("wpndatabase.db")
        })
    }

    /// 全量扫描一次，返回新增的目标通知。
    /// 两阶段：先借用连接收集数据（collect），释放借用后再更新 seen 状态。
    pub fn poll(&mut self, out: &mut Vec<Notification>) {
        if self.conn.is_none() {
            let Some(path) = Self::db_path() else { return };
            match Connection::open_with_flags(
                path,
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            ) {
                Ok(c) => self.conn = Some(c),
                Err(_) => return,
            }
        }

        // 阶段一：不可变借用连接收集数据（借用在块结束时释放）
        let collected: Option<(Vec<RawRow>, Vec<Handler>)> = {
            let conn = match self.conn.as_ref() {
                Some(c) => c,
                None => return,
            };
            Self::collect(conn)
        };

        let Some((rows, handlers)) = collected else {
            self.conn = None; // 查询失败：连接失效，下轮重开
            return;
        };

        // 阶段二：更新 seen 状态并产出新增通知
        let mut current: HashSet<i64> = HashSet::new();
        let mut new_rows: Vec<RawRow> = Vec::new();
        for r in rows {
            current.insert(r.0);
            if !self.seen.contains(&r.0) {
                self.seen.insert(r.0);
                if !self.first_scan {
                    new_rows.push(r);
                }
            }
        }
        self.seen.retain(|id| current.contains(id));
        self.first_scan = false;

        for (id, handler_id, arrival, payload) in new_rows {
            let Some((_, aumid)) = handlers.iter().find(|h| h.0 == handler_id) else {
                continue;
            };
            let xml = String::from_utf8_lossy(&payload);
            let texts = extract_texts(&xml);
            let (title, content, app, source) = if let Some(_pkg) =
                crate::notify::phone_link_package(aumid)
            {
                // Phone Link：texts[0]=应用名 [1]=发送人 [2]=内容
                (
                    texts.get(1).cloned().unwrap_or_default(),
                    texts.get(2..).map(|s| s.join(" ")).unwrap_or_default(),
                    texts.first().cloned().unwrap_or_else(|| app_display_name(aumid)),
                    Source::PhoneLink,
                )
            } else {
                let t = texts.first().cloned().unwrap_or_default();
                if !is_target_app(aumid, &t) {
                    continue;
                }
                (
                    t,
                    texts.get(1..).map(|s| s.join(" ")).unwrap_or_default(),
                    app_display_name(aumid),
                    Source::Windows,
                )
            };
            out.push(Notification {
                id,
                app_name: app,
                app_id: aumid.clone(),
                title,
                content,
                timestamp: filetime_to_ms(arrival),
                source,
            });
        }
    }

    /// 借用连接收集全部 toast 行与 handler 映射；查询失败返回 None（视为连接失效）
    fn collect(conn: &Connection) -> Option<(Vec<RawRow>, Vec<Handler>)> {
        let mut stmt = conn
            .prepare(
                "SELECT Id, HandlerId, CAST(ArrivalTime AS INTEGER), Payload \
                 FROM Notification WHERE Type = 'toast'",
            )
            .ok()?;
        let mut rows: Vec<RawRow> = Vec::new();
        if let Ok(iter) = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, Vec<u8>>(3)?,
            ))
        }) {
            rows.extend(iter.flatten());
        }
        let mut handlers: Vec<Handler> = Vec::new();
        if let Ok(mut stmt) = conn.prepare("SELECT RecordId, PrimaryId FROM NotificationHandler") {
            if let Ok(iter) = stmt.query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            }) {
                handlers.extend(iter.flatten());
            }
        }
        Some((rows, handlers))
    }
}
