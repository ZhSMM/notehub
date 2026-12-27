//! 双链解析命令。

use tauri::State;

use crate::error::AppResult;
use crate::models::dto::WikilinkTarget;
use crate::services::wikilink_service;
use crate::state::AppState;

/// 解析 `[[标题]]` 指向的笔记。
///
/// 返回值里 `uid` 为 null 表示"这篇笔记还不存在"，
/// 前端据此显示成"未创建"的样式。
#[tauri::command]
pub async fn resolve_wikilink(
    state: State<'_, AppState>,
    title: String,
) -> AppResult<WikilinkTarget> {
    let inner = state.lock();
    let db = inner.db()?;
    wikilink_service::resolve(db, &title)
}

/// 列出所有笔记标题（供双链补全用）。
#[tauri::command]
pub async fn list_note_titles(state: State<'_, AppState>) -> AppResult<Vec<(String, String)>> {
    let inner = state.lock();
    let db = inner.db()?;
    wikilink_service::all_titles(db)
}
