//! 双链（`[[标题]]`）解析服务。
//!
//! 【双链是什么】
//! 在笔记里写 `[[Tauri 架构]]`，渲染后就是一个可以点击的链接，
//! 点进去直接跳到那篇笔记。这比"文件夹路径"更灵活——
//! 笔记改名了，双链也不会断（因为链接存的是**标题**，
//! 而标题背后是稳定的 UUID）。
//!
//! 【歧义处理】
//! 库里可能有两篇同名笔记。这时不能随便挑一个，
//! 规则是：**指向最近更新的那个**，同时标记 `ambiguous = true`，
//! 让前端提示用户"存在多个同名笔记"。

use rusqlite::Connection;

use crate::error::AppResult;
use crate::models::dto::WikilinkTarget;

/// 解析一个双链标题。
pub fn resolve(db: &Connection, title: &str) -> AppResult<WikilinkTarget> {
    let title = title.trim();
    if title.is_empty() {
        return Ok(WikilinkTarget {
            uid: None,
            title: title.to_string(),
            exists: false,
            ambiguous: false,
        });
    }

    // 精确匹配标题（忽略大小写），按更新时间倒序
    let mut stmt = db.prepare(
        "SELECT uid, title FROM nodes
         WHERE trashed_at IS NULL AND LOWER(title) = LOWER(?1)
         ORDER BY updated_at DESC",
    )?;
    let matches: Vec<(String, String)> = stmt
        .query_map([title], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    match matches.first() {
        // 精确命中
        Some((uid, real_title)) => Ok(WikilinkTarget {
            uid: Some(uid.clone()),
            title: real_title.clone(),
            exists: true,
            ambiguous: matches.len() > 1,
        }),
        // 没命中：再试试"文件名相同"的（用户可能写的是文件名而不是标题）
        None => {
            let mut stmt = db.prepare(
                "SELECT uid, title FROM nodes
                 WHERE trashed_at IS NULL AND LOWER(slug) = LOWER(?1)
                 ORDER BY updated_at DESC",
            )?;
            let by_slug: Vec<(String, String)> = stmt
                .query_map([title], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            match by_slug.first() {
                Some((uid, real_title)) => Ok(WikilinkTarget {
                    uid: Some(uid.clone()),
                    title: real_title.clone(),
                    exists: true,
                    ambiguous: by_slug.len() > 1,
                }),
                None => Ok(WikilinkTarget {
                    uid: None,
                    title: title.to_string(),
                    exists: false,
                    ambiguous: false,
                }),
            }
        }
    }
}

/// 列出所有标题（供前端做"补全"或"提示"用）。
pub fn all_titles(db: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut stmt = db.prepare(
        "SELECT uid, title FROM nodes WHERE trashed_at IS NULL AND kind = 1 ORDER BY title",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}
