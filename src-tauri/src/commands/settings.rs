//! 应用设置相关的命令：读取、修改、清理过期的回收站条目。
//!
//! 【在架构中的位置】命令层只做三件事：校验入参、调 service、把错误转成能序列化的形式。
//! 具体逻辑在 `settings.rs`（读写文件）和 `services/note_service.rs`（清理回收站）里。

use tauri::{AppHandle, Emitter, State};

use crate::error::AppResult;
use crate::events::{TREE_CHANGED, TreeChanged};
use crate::models::dto::SettingsDto;
use crate::services::note_service;
use crate::settings::AppSettings;
use crate::state::AppState;

/// 把内部的设置结构转成给前端的 DTO。
fn to_dto(settings: &AppSettings) -> SettingsDto {
    SettingsDto {
        write_back_ids: settings.write_back_ids,
        trash_retention_days: settings.trash_retention_days,
    }
}

/// 读取当前设置。
#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<SettingsDto> {
    let inner = state.lock();
    Ok(to_dto(&inner.settings))
}

/// 修改设置并**立即落盘**。
///
/// 【为什么参数是分开的两个标量，而不是一个 settings 对象】
///   Tauri 的命令参数是"扁平"的：前端 invoke 时传的对象会逐个字段对上形参。
///   写成 `set_settings(settings: SettingsDto)` 也能工作，
///   但那样前端就得把整个设置对象传回来，将来加字段时旧前端会传不全。
///   分开写更明确：这次只改回收站保留期。
#[tauri::command]
pub fn set_settings(
    state: State<'_, AppState>,
    trash_retention_days: Option<u32>,
    write_back_ids: Option<bool>,
) -> AppResult<SettingsDto> {
    let mut settings = {
        let inner = state.lock();
        inner.settings.clone()
    };

    if let Some(days) = trash_retention_days {
        // 上限 3650 天（十年）：再长就没有实际意义了，
        // 而且一个离谱的值会让"保留期"这个概念失去意义。
        settings.trash_retention_days = days.min(3650);
    }
    if let Some(flag) = write_back_ids {
        settings.write_back_ids = flag;
    }

    // 落盘（写失败会返回错误，此时内存里的值也会被回滚——见 state::update_settings）
    state.update_settings(settings.clone())?;
    Ok(to_dto(&settings))
}

/// **立刻**清理超过保留期的回收站条目。
///
/// 正常情况下这个动作是自动的（打开笔记库时跑一次），
/// 这个命令是给用户在设置面板里点"立即清理"用的。
///
/// 返回被删除的条目数。
#[tauri::command]
pub async fn purge_expired_trash(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<i64> {
    let removed = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        let days = inner.settings.trash_retention_days;
        note_service::purge_expired_trash(vault, db, days)?
    };

    if removed > 0 {
        // 回收站变了 → 广播一下，让前端刷新面板
        let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    }
    Ok(removed)
}
