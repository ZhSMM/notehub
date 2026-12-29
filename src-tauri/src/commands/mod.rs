//! Tauri 命令：前端能调用的所有后端入口。
//!
//! 【分层铁律】命令层只做三件事：
//! 1. 校验入参；
//! 2. 调 service；
//! 3. 把错误转成能序列化的形式抛给前端。
//!
//! **不要**在命令层写 SQL、碰文件、或者做业务判断。
//! 命令是"薄"的，这样 service 层才能被单元测试直接调用。

pub mod asset;
pub mod backup;
pub mod node;
pub mod search;
pub mod settings;
pub mod vault;
pub mod wikilink;

use crate::error::AppError;

/// 把命令清单集中注册到 Tauri。
///
/// 【为什么用 collect 而不是手写一长串】
/// `tauri::generate_handler!` 需要在编译期列出所有命令，
/// 漏掉一个前端调用就会在运行时才报错。
pub fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        vault::open_vault,
        vault::get_vault_info,
        vault::reindex_vault,
        node::get_tree,
        node::create_note,
        node::create_folder,
        node::read_note,
        node::save_note,
        node::rename_node,
        node::move_node,
        node::delete_to_trash,
        node::list_trash,
        node::restore_from_trash,
        node::empty_trash,
        node::toggle_star,
        node::list_starred,
        node::list_recent,
        node::touch_recent,
        search::search,
        search::nodes_by_tag,
        search::list_tags,
        wikilink::resolve_wikilink,
        wikilink::list_note_titles,
        backup::export_nodes,
        backup::import_files,
        backup::save_note_as,
        settings::get_settings,
        settings::set_settings,
        settings::purge_expired_trash,
        asset::save_asset,
    ]
}

/// 便捷函数：把任意错误转成 AppError。
pub fn to_app_error(e: impl std::fmt::Display) -> AppError {
    AppError::unknown(e.to_string())
}
