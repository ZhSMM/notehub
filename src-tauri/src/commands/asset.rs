//! 素材相关的命令。
//!
//! 【在架构中的位置】
//!   command 层：只做**入参校验**和**错误包装**，业务逻辑在 `services/asset_service.rs`。
//!
//! 【初学者先看这里】为什么图片要"先变成 base64 再传"？
//!   Tauri 的命令参数默认是 JSON，而 JSON 只能传文本。
//!   所以前端把图片的字节编码成 base64（一种"用文本表示字节"的编码），
//!   后端再解码回字节。代价是体积会涨约 1/3，可以接受——
//!   真正的二进制通道（自定义协议）我们用在前端的**读取**那一侧。

use base64::Engine;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::models::dto::AssetDto;
use crate::services::asset_service;
use crate::state::AppState;

/// 把一张图片存进笔记库（笔记旁边的 `assets/` 目录）。
///
/// - `uid`：目标笔记的 uid。图片会放在**它所在目录**下。
/// - `file_name`：文件名（后端会清洗 + 去重 + 校验扩展名）。
/// - `data_base64`：图片内容的 base64 编码。
///
/// 返回落盘后的路径信息，前端拿 `rel_path` 拼 Markdown 引用。
#[tauri::command]
pub async fn save_asset(
    state: State<'_, AppState>,
    uid: String,
    file_name: String,
    data_base64: String,
) -> AppResult<AssetDto> {
    let inner = state.lock();
    let vault = inner.vault()?;
    let db = inner.db()?;

    // 解 base64。失败说明前端传来的东西不是合法的 base64。
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| AppError::InvalidPath(format!("图片数据解码失败：{e}")))?;

    asset_service::save_asset(vault, db, &uid, &file_name, &bytes)
}
