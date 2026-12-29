//! 素材服务：把图片存进笔记库。
//!
//! 【在架构中的位置】
//!   service 层：编排业务流程（查节点 → 算目录 → 写文件 → 组装返回值），
//!   不直接写 SQL、也不自己实现路径规则（那些在 `fs::asset.rs`）。
//!
//! 【一次"粘贴图片"的完整链路】
//!   1. 用户在编辑器里粘贴了一张图；
//!   2. 前端把图片读成 base64，调 `save_asset(uid, 文件名, base64)`；
//!   3. 后端找到这篇笔记 → 算出 `assets/` 目录 → 清洗文件名 → 去重 → 原子写；
//!   4. 后端返回**相对该笔记目录**的路径（`assets/图 1.png`）；
//!   5. 前端在光标处插入 `![](assets/图 1.png)`。

use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::fs::asset::{self, ASSETS_DIR, MAX_ASSET_BYTES};
use crate::fs::atomic;
use crate::fs::vault::Vault;
use crate::models::dto::AssetDto;

/// 把一段图片数据存进「这篇笔记旁边的 `assets/` 目录」。
///
/// - `uid`：目标笔记。素材会放在**它所在目录**下。
/// - `file_name`：用户给的文件名（可能被清洗过）。
/// - `data`：图片的字节内容。
///
/// 返回素材的路径信息（前端拿 `rel_path` 拼 Markdown）。
pub fn save_asset(
    vault: &Vault,
    db: &Connection,
    uid: &str,
    file_name: &str,
    data: &[u8],
) -> AppResult<AssetDto> {
    // ---- 1. 找到这篇笔记 ----
    let node = crate::db::repo::node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("笔记不存在：{uid}")))?;
    if node.kind != crate::models::NodeKind::Note.as_i8() {
        return Err(AppError::InvalidPath("只能给笔记添加图片".into()));
    }

    // ---- 2. 大小限制 ----
    if data.is_empty() {
        return Err(AppError::InvalidPath("图片内容是空的".into()));
    }
    if data.len() > MAX_ASSET_BYTES {
        return Err(AppError::InvalidPath(format!(
            "图片太大了（{} KB），上限是 {} KB",
            data.len() / 1024,
            MAX_ASSET_BYTES / 1024
        )));
    }

    // ---- 3. 算出 assets 目录（库内相对路径）----
    // 笔记的 rel_path 形如 "工作/周报.md"，它的父目录就是 "工作"。
    let note_dir_rel = match node.rel_path.rfind('/') {
        Some(idx) => &node.rel_path[..idx],
        None => "",
    };
    let assets_dir_rel = if note_dir_rel.is_empty() {
        ASSETS_DIR.to_string()
    } else {
        format!("{note_dir_rel}/{ASSETS_DIR}")
    };
    let assets_dir = vault.resolve(&assets_dir_rel)?;
    std::fs::create_dir_all(&assets_dir)?;

    // ---- 4. 清洗文件名 + 去重 ----
    let safe_name = asset::sanitize_file_name(file_name)?;
    let final_path = asset::unique_path(&assets_dir, &safe_name);
    let final_name = final_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(safe_name);

    // ---- 5. 原子写 ----
    atomic::write_atomic_bytes(&final_path, data)?;

    // ---- 6. 组装返回值 ----
    // `rel_path` 是**相对这篇笔记所在目录**的路径，
    // 前端拿它直接拼 `![](...)` 就行，不用关心笔记在库里的哪一层。
    let rel_path = format!("{ASSETS_DIR}/{final_name}");
    Ok(AssetDto {
        file_name: final_name.clone(),
        rel_path,
        vault_rel_path: format!("{assets_dir_rel}/{final_name}"),
        size: data.len() as u64,
        mime: asset::mime_of_path(&final_path).to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::note_service;

    /// 造一个临时库 + 一篇笔记，返回 (Vault, Connection, 笔记 uid)
    ///
    /// 【为什么要用两个临时目录】
    ///   索引数据库现在住在笔记库里面（`<库根>/.notehub/`），
    ///   如果测试把两者合在一起，扫描器会把索引目录也当成笔记库的子目录。
    fn 临时库() -> (tempfile::TempDir, Vault, Connection, String) {
        let vault_dir = tempfile::tempdir().unwrap();
        let app_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();
        let db = crate::db::pool::open(&vault, Some(app_dir.path())).unwrap();
        let note = note_service::create_note(&vault, &db, None, "周报").unwrap();
        (vault_dir, vault, db, note.uid)
    }

    #[test]
    fn 图片存到笔记旁边的assets目录() {
        let (_vd, vault, db, uid) = 临时库();
        let dto = save_asset(&vault, &db, &uid, "图 1.png", b"\x89PNG\r\n\x1a\n").unwrap();
        assert_eq!(dto.rel_path, "assets/图 1.png");
        assert!(vault.root().join("assets").join("图 1.png").exists());
        assert_eq!(dto.mime, "image/png");
    }

    #[test]
    fn 子目录里的笔记图片存在同级assets目录() {
        let (_vd, vault, db, uid) = 临时库();
        let folder = note_service::create_folder(&vault, &db, None, "工作").unwrap();
        let note = note_service::create_note(&vault, &db, Some(&folder.uid), "周报").unwrap();
        let dto = save_asset(&vault, &db, &note.uid, "a.png", b"x").unwrap();
        assert_eq!(dto.rel_path, "assets/a.png");
        assert_eq!(dto.vault_rel_path, "工作/assets/a.png");
        assert!(vault.root().join("工作/assets/a.png").exists());
    }

    #[test]
    fn 同名图片自动加序号不覆盖旧的() {
        let (_vd, vault, db, uid) = 临时库();
        let a = save_asset(&vault, &db, &uid, "a.png", b"1").unwrap();
        let b = save_asset(&vault, &db, &uid, "a.png", b"2").unwrap();
        assert_eq!(a.rel_path, "assets/a.png");
        assert_eq!(b.rel_path, "assets/a-1.png");
        assert_eq!(std::fs::read(vault.root().join("assets/a.png")).unwrap(), b"1");
    }

    #[test]
    fn 路径穿越的文件名被挡住() {
        let (_vd, vault, db, uid) = 临时库();
        let dto = save_asset(&vault, &db, &uid, "../../evil.png", b"x").unwrap();
        // 只剩最后一段
        assert_eq!(dto.rel_path, "assets/evil.png");
        assert!(!vault.root().join("evil.png").exists());
    }

    #[test]
    fn 非图片格式被拒绝() {
        let (_vd, vault, db, uid) = 临时库();
        assert!(save_asset(&vault, &db, &uid, "evil.exe", b"x").is_err());
    }

    #[test]
    fn 空内容被拒绝() {
        let (_vd, vault, db, uid) = 临时库();
        assert!(save_asset(&vault, &db, &uid, "a.png", b"").is_err());
    }

    #[test]
    fn 超大文件被拒绝() {
        let (_vd, vault, db, uid) = 临时库();
        let big = vec![0u8; MAX_ASSET_BYTES + 1];
        assert!(save_asset(&vault, &db, &uid, "a.png", &big).is_err());
    }
}
