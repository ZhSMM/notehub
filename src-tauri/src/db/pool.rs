//! 数据库连接管理。
//!
//! 【初学者先看这里】SQLite 的数据库就是一个文件。`Connection` 就相当于"打开了这个文件"。
//! Tauri 的命令是并发的，如果每个命令都自己开一个连接，会遇到 SQLite 的写锁竞争，
//! 所以我们**全局只用一个连接**，用互斥锁保护。
//!
//! 【三个关键 PRAGMA】
//! - `journal_mode=WAL`：**日志模式**。开启后读写可以并发（写不阻塞读），
//!   笔记软件一边自动保存一边搜索是常态，这个必须开。
//! - `foreign_keys=ON`：让外键约束真正生效。SQLite 默认是**关闭**的，
//!   不开的话删文件夹时子节点会变成孤儿。
//! - `busy_timeout=5000`：拿不到锁时最多等 5 秒，而不是立刻报错。

use std::path::Path;
use std::time::Duration;

use rusqlite::Connection;

use crate::db::schema::SCHEMA_SQL;
use crate::error::AppResult;
use crate::fs::vault::Vault;

/// 打开（或创建）某个笔记库对应的索引数据库。
///
/// 索引文件放在**系统应用数据目录**，不在笔记库内部：
/// 笔记库是用户的数据（要能被 Git 管理），索引是我们派生的缓存（随时可重建）。
pub fn open(app_data_dir: &Path, vault: &Vault) -> AppResult<Connection> {
    std::fs::create_dir_all(app_data_dir)?;
    let db_path = app_data_dir.join(vault.db_file_name());

    let conn = Connection::open(&db_path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(Duration::from_secs(5))?;
    // synchronous=NORMAL 是 WAL 模式下的推荐值：崩溃最多丢最后一次事务，
    // 但速度比 FULL 快很多。对笔记应用来说可以接受。
    conn.pragma_update(None, "synchronous", "NORMAL")?;

    conn.execute_batch(SCHEMA_SQL)?;
    Ok(conn)
}

/// 读取一个设置项。
pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let mut stmt = conn.prepare("SELECT value FROM app_settings WHERE key = ?1")?;
    let mut rows = stmt.query([key])?;
    Ok(match rows.next()? {
        Some(row) => Some(row.get(0)?),
        None => None,
    })
}

/// 写入一个设置项。
pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![key, value],
    )?;
    Ok(())
}
