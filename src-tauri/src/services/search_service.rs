//! 全文搜索服务。
//!
//! 【中文能不能搜到？】能，但需要两边配合：
//! - 索引侧：写入时把中文展开成"单字 + 相邻双字"（`text::expand_cjk`）；
//! - 查询侧：查询时用同样的规则展开，并拼成**短语查询**。
//! 详见 `crate::text` 模块的详细说明，这里不再重复。

use rusqlite::Connection;

use crate::db::repo::node_repo;
use crate::error::AppResult;
use crate::models::dto::SearchHitDto;
use crate::text::build_match_query;

/// 全文搜索标题和正文。
///
/// `bm25(note_fts)` 是 FTS5 内置的排序函数：分数**越小越相关**
/// （bm25 返回的是"负的对数似然"，SQLite 内部会处理好方向）。
pub fn search(db: &Connection, query: &str, limit: i64) -> AppResult<Vec<SearchHitDto>> {
    let Some(match_query) = build_match_query(query) else {
        return Ok(Vec::new());
    };
    let limit = limit.clamp(1, 200);

    let mut stmt = db.prepare(
        "SELECT n.uid, n.title, n.rel_path,
                snippet(note_fts, 1, '<mark>', '</mark>', '…', 16) AS frag,
                bm25(note_fts) AS score
         FROM note_fts
         JOIN nodes n ON n.id = note_fts.rowid
         WHERE note_fts MATCH ?1 AND n.trashed_at IS NULL
         ORDER BY score
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(rusqlite::params![match_query, limit], |r| {
        Ok(SearchHitDto {
            uid: r.get(0)?,
            title: r.get(1)?,
            rel_path: r.get(2)?,
            snippet: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
            score: r.get::<_, f64>(4).unwrap_or(0.0),
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 按标签筛选节点。
pub fn by_tag(db: &Connection, tag: &str) -> AppResult<Vec<crate::models::dto::NodeDto>> {
    let mut stmt = db.prepare(
        "SELECT n.* FROM nodes n
         JOIN node_tags nt ON nt.node_uid = n.uid
         JOIN tags t ON t.id = nt.tag_id
         WHERE t.name = ?1 AND n.trashed_at IS NULL
         ORDER BY n.updated_at DESC",
    )?;
    let rows = stmt.query_map([tag], |r| crate::models::map_node(r))?;
    let list = rows.collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::with_capacity(list.len());
    for row in list {
        out.push(crate::fs::scanner::to_dto(db, &row)?);
    }
    Ok(out)
}

/// 列出所有标签及使用次数。
pub fn list_tags(db: &Connection) -> AppResult<Vec<crate::models::dto::TagDto>> {
    let tags = node_repo::list_tags(db)?;
    Ok(tags
        .into_iter()
        .map(|(name, count)| crate::models::dto::TagDto { name, count })
        .collect())
}
