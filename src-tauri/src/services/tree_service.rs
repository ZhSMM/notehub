//! 目录树服务：查询树、重建索引。
//!
//! 【初学者先看这里】树在数据库里是**邻接表**（`parent_uid` 自引用）：
//! 每个节点只知道自己的父节点是谁。
//! 要把整棵树还原出来，就是从根节点开始一层层往下查。
//! 笔记树通常很浅（< 10 层）、节点不多（万级），
//! 所以这里提供两种取法：
//! - `list_children`：按需取某一层（懒加载，树很大时用这个）；
//! - `list_all`：一次性取全树（节点少时用这个，前端渲染更快）。

use rusqlite::Connection;

use crate::db::repo::node_repo;
use crate::error::AppResult;
use crate::fs::scanner::{self, ScanOptions, ScanReport};
use crate::fs::vault::Vault;
use crate::models::dto::NodeDto;

/// 取某个父节点下的直接子节点。
pub fn children(db: &Connection, parent_uid: Option<&str>) -> AppResult<Vec<NodeDto>> {
    let rows = node_repo::list_children(db, parent_uid)?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(scanner::to_dto(db, &row)?);
    }
    Ok(out)
}

/// 取整棵树。
pub fn all(db: &Connection) -> AppResult<Vec<NodeDto>> {
    let rows = node_repo::list_all(db)?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(scanner::to_dto(db, &row)?);
    }
    Ok(out)
}

/// 重建索引：重新扫描整个笔记库，让索引和磁盘完全一致。
///
/// 【什么时候需要】索引数据库损坏、换了机器、从 Git 拉了一份新的笔记库。
/// 因为所有权威数据都在文件系统里，重建索引**不会丢任何笔记**。
pub fn reindex(vault: &Vault, db: &Connection, opts: &ScanOptions) -> AppResult<ScanReport> {
    scanner::scan(vault, db, opts)
}
