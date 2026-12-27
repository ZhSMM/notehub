//! 节点相关的命令：目录树、笔记增删改查、回收站。

use tauri::{AppHandle, Emitter, State};

use crate::error::AppResult;
use crate::events::{TREE_CHANGED, TreeChanged};
use crate::models::dto::{NodeDto, NoteContentDto, TrashItemDto};
use crate::services::{note_service, tree_service};
use crate::state::AppState;

/// 取某个父节点下的直接子节点。`parent_uid` 为 null 时取根层级。
#[tauri::command]
pub async fn get_tree(
    state: State<'_, AppState>,
    parent_uid: Option<String>,
) -> AppResult<Vec<NodeDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    tree_service::children(db, parent_uid.as_deref())
}

/// 新建一篇笔记。
#[tauri::command]
pub async fn create_note(
    app: AppHandle,
    state: State<'_, AppState>,
    parent_uid: Option<String>,
    title: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::create_note(vault, db, parent_uid.as_deref(), &title)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::of(vec![dto.uid.clone()]));
    Ok(dto)
}

/// 新建一个文件夹。
#[tauri::command]
pub async fn create_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    parent_uid: Option<String>,
    title: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::create_folder(vault, db, parent_uid.as_deref(), &title)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::of(vec![dto.uid.clone()]));
    Ok(dto)
}

/// 读取一篇笔记的完整内容。
#[tauri::command]
pub async fn read_note(
    state: State<'_, AppState>,
    uid: String,
) -> AppResult<NoteContentDto> {
    let inner = state.lock();
    let vault = inner.vault()?;
    let db = inner.db()?;
    note_service::read_note(vault, db, &uid)
}

/// 保存一篇笔记（前端传整篇原文，含 front-matter）。
#[tauri::command]
pub async fn save_note(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
    content: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::save_note(vault, db, &uid, &content)?
    };
    // 保存可能改了标题和标签，树上的显示要跟着更新
    let _ = app.emit(TREE_CHANGED, TreeChanged::of(vec![uid]));
    Ok(dto)
}

/// 重命名节点。
#[tauri::command]
pub async fn rename_node(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
    title: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::rename_node(vault, db, &uid, &title)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(dto)
}

/// 移动节点（拖拽换位置 / 调整同级排序）。
///
/// 【参数语义，别搞反】
/// - `new_parent_uid = Some(x)`：移到 x 下面；
/// - `new_parent_uid = None`：**移到库根**（不是"保持原父目录"）；
/// - `index = Some(i)`：插到目标父目录的第 i 个位置；`None` 表示追加到末尾。
///
/// 后端会做防环校验（不能把节点移进它自己的子节点下）。
#[tauri::command]
pub async fn move_node(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
    new_parent_uid: Option<String>,
    index: Option<i64>,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::move_node(vault, db, &uid, new_parent_uid.as_deref(), index)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(dto)
}

/// 把节点移到回收站。
#[tauri::command]
pub async fn delete_to_trash(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
) -> AppResult<()> {
    {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::delete_to_trash(vault, db, &uid)?;
    }
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(())
}

/// 列出回收站内容。
#[tauri::command]
pub async fn list_trash(state: State<'_, AppState>) -> AppResult<Vec<TrashItemDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    note_service::list_trash(db)
}

/// 从回收站还原。
#[tauri::command]
pub async fn restore_from_trash(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::restore_from_trash(vault, db, &uid)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(dto)
}

/// 清空回收站（**物理删除**，不可恢复）。
///
/// 前端必须先弹二次确认框再调用这个命令。
#[tauri::command]
pub async fn empty_trash(app: AppHandle, state: State<'_, AppState>) -> AppResult<i64> {
    let removed = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::empty_trash(vault, db)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(removed)
}

/// 切换书签。
#[tauri::command]
pub async fn toggle_star(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
) -> AppResult<NodeDto> {
    let dto = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        note_service::toggle_star(vault, db, &uid)?
    };
    let _ = app.emit(TREE_CHANGED, TreeChanged::of(vec![uid]));
    Ok(dto)
}

/// 列出所有书签。
#[tauri::command]
pub async fn list_starred(state: State<'_, AppState>) -> AppResult<Vec<NodeDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    note_service::list_starred(db)
}

/// 列出最近打开的笔记。
#[tauri::command]
pub async fn list_recent(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> AppResult<Vec<NodeDto>> {
    let inner = state.lock();
    let db = inner.db()?;
    note_service::list_recent(db, limit.unwrap_or(20))
}

/// 记录一次"打开"（供最近列表使用）。
#[tauri::command]
pub async fn touch_recent(state: State<'_, AppState>, uid: String) -> AppResult<()> {
    let inner = state.lock();
    let db = inner.db()?;
    note_service::touch_recent(db, &uid)
}
