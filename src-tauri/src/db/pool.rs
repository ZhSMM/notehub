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

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;

use crate::db::schema::SCHEMA_SQL;
use crate::error::AppResult;
use crate::fs::vault::Vault;

/// 打开（或创建）某个笔记库对应的索引数据库。
///
/// 【索引库放在哪】
/// 放在**笔记库自己的** `.notehub/` 目录下：`<库根>/.notehub/index.db`。
/// 一眼就能在文件管理器里找到，出问题时好排查。
/// 代价是它会出现在用户的 Git 仓库里——所以应用会在库根自动维护一份
/// `.gitignore`，把索引、日志、回收站排除掉（见 `fs::gitignore`）。
///
/// 【`legacy_dir` 是干什么的】
/// 0.2.x 之前索引放在系统应用数据目录（`%APPDATA%\com.notehub.desktop\`）。
/// 升级后如果新位置还没有索引，就把这个旧文件**复制**过来，
/// 用户不用等重建、也不用丢"最近打开"的历史。旧文件保留在原地不动
/// （万一用户回退旧版本，还能用回它的索引）。
pub fn open(vault: &Vault, legacy_dir: Option<&Path>) -> AppResult<Connection> {
    let db_path = vault.index_db_path();
    if let Some(dir) = legacy_dir {
        migrate_legacy_index(dir, vault, &db_path)?;
    }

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

/// 把旧版本留在系统目录里的索引复制到库内。
///
/// 【为什么要连 `-wal` / `-shm` 一起复制】
/// 索引用 WAL 模式：最近写入的数据可能还留在 `-wal`（预写日志）文件里，
/// 真正的数据页才在 `.db` 里。只复制 `.db` 会丢掉最后几次写入。
///
/// 【为什么是复制不是移动】
/// 旧文件留在原地，用户万一回退到旧版本还能接着用；而且万一新位置有问题，
/// 原文件还在，复制是更安全的方向。
fn migrate_legacy_index(legacy_dir: &Path, vault: &Vault, target: &Path) -> AppResult<()> {
    if target.exists() {
        // 新位置已经有索引了，不用管旧文件
        return Ok(());
    }
    let base = legacy_dir.join(vault.legacy_db_file_name());
    if !base.exists() {
        return Ok(());
    }
    // SQLite 的三个文件：主库 + WAL 预写日志 + 共享内存索引
    for suffix in ["", "-wal", "-shm"] {
        let src = PathBuf::from(format!("{}{suffix}", base.display()));
        if !src.exists() {
            continue;
        }
        let dst = PathBuf::from(format!("{}{suffix}", target.display()));
        if let Err(e) = std::fs::copy(&src, &dst) {
            // 搬不动就算了：索引可以重建，笔记不会丢，不该因此打不开库
            tracing::warn!("复制旧索引 {} 失败：{e}", src.display());
        } else {
            tracing::info!("已把旧索引迁移到库内：{}", dst.display());
        }
    }
    Ok(())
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
