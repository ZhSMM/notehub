//! 导入导出命令。

use std::path::PathBuf;

use tauri::{AppHandle, Emitter, State};

use crate::error::AppResult;
use crate::events::{TREE_CHANGED, TreeChanged};
use crate::models::dto::{ExportFormat, ImportReport};
use crate::services::backup_service;
use crate::state::AppState;

/// 导出选中的节点到指定路径。
///
/// `dest_path` 由前端先用"另存为"对话框拿到，
/// 后端只负责把内容写过去（不弹对话框，保持后端无状态）。
///
/// 返回实际写入的路径。
#[tauri::command]
pub async fn export_nodes(
    app: AppHandle,
    state: State<'_, AppState>,
    uids: Vec<String>,
    format: ExportFormat,
    dest_path: String,
) -> AppResult<String> {
    let written = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        backup_service::export(vault, db, &uids, format, &PathBuf::from(&dest_path))?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(written)
}

/// 导入文件（.md 或 .zip）到指定目录。
///
/// `target_uid` 为 null 表示导入到库根。
#[tauri::command]
pub async fn import_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    target_uid: Option<String>,
) -> AppResult<ImportReport> {
    let report = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        backup_service::import(vault, db, &paths, target_uid.as_deref())?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(report)
}

/// 把指定内容**另存**为一个新文件（**不改动**原笔记）。
///
/// 【用途：处理"外部修改冲突"】
///   用户在 VSCode 里改了同一篇笔记，应用这边的编辑框里也有未保存的改动，
///   两边不一样。这时用户可以选择"把我的版本另存到别处"——
///   这样两边的改动都保住了，谁也不覆盖谁。
///
/// 【为什么不复用 export_nodes】
///   `export_nodes` 导出的是**磁盘上**的内容；
///   而冲突时用户想保住的是**编辑框里**那份还没保存的内容。两者不是一回事。
///
/// `dest_path` 由前端用"另存为"对话框拿到。
#[tauri::command]
pub async fn save_note_as(
    state: State<'_, AppState>,
    uid: String,
    content: String,
    dest_path: String,
) -> AppResult<String> {
    let inner = state.lock();
    let db = inner.db()?;
    backup_service::save_note_as(db, &uid, &content, &PathBuf::from(&dest_path))
}
