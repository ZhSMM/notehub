//! 搜索与标签命令。

use tauri::State;

use crate::error::AppResult;
use crate::models::dto::{SearchHitDto, TagDto};
use crate::services::search_service;
use crate::state::AppState;

/// 全文搜索（标题 + 正文）。
///
/// 查询串的构造在 `crate::text::build_match_query` 里：
/// 中文会展开成"单字 + 双字"并用引号包成短语，
/// 这样才能真正搜到中文子串。
#[tauri::command]
pub async fn search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> AppResult<Vec<SearchHitDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    search_service::search(db, &query, limit.unwrap_or(50))
}

/// 按标签筛选节点。
#[tauri::command]
pub async fn nodes_by_tag(
    state: State<'_, AppState>,
    tag: String,
) -> AppResult<Vec<crate::models::dto::NodeDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    search_service::by_tag(db, &tag)
}

/// 列出所有标签及其使用次数。
#[tauri::command]
pub async fn list_tags(state: State<'_, AppState>) -> AppResult<Vec<TagDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    search_service::list_tags(db)
}
