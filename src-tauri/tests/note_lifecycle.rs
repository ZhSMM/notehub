//! 集成测试：用临时目录当"虚拟笔记库"，跑完整的业务流程。
//!
//! 【为什么要有集成测试】
//! 单元测试只能验证单个函数。真正容易出问题的是**跨层协作**：
//! 文件写了但索引没更新、删除后还原不回来、重命名后路径没同步……
//! 这些只有把整条链路跑一遍才能发现。

use notehub_lib::db::pool;
use notehub_lib::db::repo::node_repo;
use notehub_lib::fs::vault::Vault;
use notehub_lib::services::{note_service, search_service};
use rusqlite::Connection;
use tempfile::TempDir;

/// 准备一个虚拟笔记库 + 一个独立的索引库目录。
///
/// 【两个目录不能合并】索引数据库放在笔记库里面的话，
/// 扫描器会把索引目录也当成笔记库的子目录。
fn setup() -> (TempDir, TempDir, Vault, Connection) {
    let vault_dir = TempDir::new().unwrap();
        // `app_dir` 现在模拟的是**旧版本**放索引的位置（%APPDATA%\com.notehub.desktop\）。
    // 索引已经搬进笔记库了，但升级时需要从这里把旧索引搬过去，
    // 所以这个临时目录留下来当"旧位置"的替身。
    let app_dir = TempDir::new().unwrap();
    let vault = Vault::open(vault_dir.path()).unwrap();
    let db = pool::open(&vault, None).unwrap();
    (vault_dir, app_dir, vault, db)
}

#[test]
fn 笔记完整生命周期() {
    let (_vd, _ad, vault, db) = setup();

    // 1. 建文件夹
    let folder = note_service::create_folder(&vault, &db, None, "工作").unwrap();
    assert_eq!(folder.kind, 0, "kind=0 表示文件夹");
    assert_eq!(folder.rel_path, "工作");
    assert!(vault.root().join("工作").is_dir(), "磁盘上应该有这个目录");

    // 2. 在文件夹里建笔记
    let note = note_service::create_note(&vault, &db, Some(&folder.uid), "周报").unwrap();
    assert_eq!(note.kind, 1);
    assert_eq!(note.rel_path, "工作/周报.md");
    assert!(vault.root().join("工作/周报.md").exists());

    // 3. 读出来：应该带 front-matter
    let content = note_service::read_note(&vault, &db, &note.uid).unwrap();
    assert!(content.content.contains("id:"), "应有 id：\n{}", content.content);
    assert!(content.content.contains("title: 周报"));
    assert_eq!(content.title, "周报");

    // 4. 保存正文
    let new_text = content
        .content
        .replace("title: 周报", "title: 周报")
        .trim_end()
        .to_string()
        + "\n\n# 第一周\n\n- 完成 A\n- 完成 B\n";
    let saved = note_service::save_note(&vault, &db, &note.uid, &new_text).unwrap();
    assert!(saved.body_len > 0, "正文长度应该被统计");

    // 5. 磁盘上的文件确实变了
    let on_disk = std::fs::read_to_string(vault.root().join("工作/周报.md")).unwrap();
    assert!(on_disk.contains("完成 A"));
    assert!(on_disk.contains("id:"), "保存后 id 不能丢");

    // 6. 重命名
    let renamed = note_service::rename_node(&vault, &db, &note.uid, "月度总结").unwrap();
    assert_eq!(renamed.rel_path, "工作/月度总结.md");
    assert!(vault.root().join("工作/月度总结.md").exists());
    assert!(!vault.root().join("工作/周报.md").exists(), "旧文件应该被改名而不是复制");
    assert_eq!(renamed.uid, note.uid, "重命名不能改变 uid（书签/双链依赖它）");

    // 7. 移到回收站
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    assert!(node_repo::get_by_rel_path(&db, "工作/月度总结.md").unwrap().is_none());
    let trash = note_service::list_trash(&db).unwrap();
    assert_eq!(trash.len(), 1);
    assert_eq!(trash[0].orig_rel_path, "工作/月度总结.md");

    // 8. 还原
    let restored = note_service::restore_from_trash(&vault, &db, &note.uid).unwrap();
    assert_eq!(restored.rel_path, "工作/月度总结.md");
    assert!(vault.root().join("工作/月度总结.md").exists());
    let back = std::fs::read_to_string(vault.root().join("工作/月度总结.md")).unwrap();
    assert!(back.contains("完成 A"), "还原后内容必须完整");
}

#[test]
fn 同名笔记自动加后缀不覆盖() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "笔记").unwrap();
    let a = note_service::create_note(&vault, &db, Some(&folder.uid), "同名").unwrap();
    let b = note_service::create_note(&vault, &db, Some(&folder.uid), "同名").unwrap();
    assert_eq!(a.rel_path, "笔记/同名.md");
    assert_eq!(b.rel_path, "笔记/同名 (2).md", "同名要加后缀而不是覆盖");
    assert!(vault.root().join("笔记/同名.md").exists());
    assert!(vault.root().join("笔记/同名 (2).md").exists());
}

#[test]
fn 移动节点并防环() {
    let (_vd, _ad, vault, db) = setup();
    let parent = note_service::create_folder(&vault, &db, None, "父").unwrap();
    let child = note_service::create_folder(&vault, &db, Some(&parent.uid), "子").unwrap();
    let note = note_service::create_note(&vault, &db, Some(&child.uid), "笔记").unwrap();

    // 把笔记移到"父"下面
    let moved = note_service::move_node(&vault, &db, &note.uid, Some(&parent.uid), None).unwrap();
    assert_eq!(moved.rel_path, "父/笔记.md");
    assert!(vault.root().join("父/笔记.md").exists());

    // 防环：把"父"移进它自己的子节点"子"里，必须被拒绝
    let err = note_service::move_node(&vault, &db, &parent.uid, Some(&child.uid), None);
    assert!(err.is_err(), "移动到自己的子节点下必须失败");
}

#[test]
fn 拖到库根用null表示() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "目录").unwrap();
    let note = note_service::create_note(&vault, &db, Some(&folder.uid), "笔记").unwrap();
    assert_eq!(note.rel_path, "目录/笔记.md");

    // new_parent_uid = None 的语义是「移到库根」
    let moved = note_service::move_node(&vault, &db, &note.uid, None, None).unwrap();
    assert_eq!(moved.rel_path, "笔记.md", "应该移到库根");
    assert!(moved.parent_uid.is_none(), "父节点应该变成 None");
    assert!(vault.root().join("笔记.md").exists());
    assert!(!vault.root().join("目录/笔记.md").exists());
}

#[test]
fn 清空回收站会物理删除文件() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "要删掉").unwrap();
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    assert_eq!(note_service::list_trash(&db).unwrap().len(), 1);

    let removed = note_service::empty_trash(&vault, &db).unwrap();
    assert_eq!(removed, 1);
    assert!(note_service::list_trash(&db).unwrap().is_empty());
    // 回收站目录应该空了
    let trash = vault.trash_dir();
    if trash.exists() {
        assert_eq!(std::fs::read_dir(&trash).unwrap().count(), 0, "回收站目录应为空");
    }
}

#[test]
fn 中文全文检索能命中() {
    let (_vd, _ad, vault, db) = setup();
    std::fs::write(
        vault.root().join("cn.md"),
        "# 笔记软件\n\n这是一个关于笔记软件的中文测试文档，提到 Rust 和 Tauri。\n",
    )
    .unwrap();
    notehub_lib::fs::scanner::scan(
        &vault,
        &db,
        &notehub_lib::fs::scanner::ScanOptions::default(),
    )
    .unwrap();

    // 搜中文子串
    let hits = search_service::search(&db, "笔记", 10).unwrap();
    assert_eq!(hits.len(), 1, "应命中：{hits:?}");

    // 搜完整短语
    let hits = search_service::search(&db, "笔记软件", 10).unwrap();
    assert_eq!(hits.len(), 1, "应命中完整短语");

    // 搜拉丁文（前缀匹配）
    let hits = search_service::search(&db, "Rust", 10).unwrap();
    assert_eq!(hits.len(), 1, "应命中拉丁文");

    // 不相关内容不该命中
    let hits = search_service::search(&db, "完全不存在的词", 10).unwrap();
    assert!(hits.is_empty(), "不该命中：{hits:?}");
}

#[test]
fn 重建索引后笔记不丢() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "重要").unwrap();
    let note = note_service::create_note(&vault, &db, Some(&folder.uid), "别删我").unwrap();

    // 模拟"索引数据库损坏"：把索引表清空
    db.execute_batch("DELETE FROM nodes").unwrap();
    assert!(node_repo::list_all(&db).unwrap().is_empty());

    // 重建
    let report = notehub_lib::fs::scanner::scan(
        &vault,
        &db,
        &notehub_lib::fs::scanner::ScanOptions::default(),
    )
    .unwrap();
    assert!(report.added >= 2);

    let restored = node_repo::get_by_uid(&db, &note.uid).unwrap();
    assert!(restored.is_some(), "重建后笔记必须还在");
    assert_eq!(restored.unwrap().uid, note.uid, "uid 必须保持不变");
}
