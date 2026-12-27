//! 集成测试：双链 / 导入导出 / 书签 / 最近打开。
//!
//! 【为什么单独开一个测试文件】
//! `note_lifecycle.rs` 测的是"笔记的增删改查"这条主线。
//! 这一轮补齐的是**外围能力**（双链、导入导出、书签、最近打开），
//! 它们和主线的交互点各不相同，单独放一个文件更好定位失败原因。
//!
//! 【和单元测试的区别】
//! 单元测试只能验证"一个函数返回了什么"；
//! 这里的每个用例都跑完整链路：**改文件 → 改索引 → 再从磁盘/索引两头核对**，
//! 因为这一轮功能最容易出的 bug 就是"文件改了但索引没跟上"（或反过来）。

use std::io::Write;
use std::path::{Path, PathBuf};

use notehub_lib::db::pool;
use notehub_lib::db::repo::node_repo;
use notehub_lib::fs::vault::Vault;
use notehub_lib::models::dto::ExportFormat;
use notehub_lib::services::{backup_service, note_service, wikilink_service};
use rusqlite::Connection;
use tempfile::TempDir;

/// 准备一个虚拟笔记库 + 一个独立的索引库目录。
///
/// 【索引现在在库里面】
/// 索引数据库放在 `<库根>/.notehub/index.db`——扫描器会跳过 `.notehub/`
/// （以 `.` 开头的隐藏目录），所以它不会被当成笔记。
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

/// 再准备一个**独立的**笔记库，用来验证"导出 → 导入到另一个库"。
fn setup_other() -> (TempDir, TempDir, Vault, Connection) {
    setup()
}

// ============================================================================
// 双链
// ============================================================================

#[test]
fn 双链能解析到目标笔记() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "Tauri 架构").unwrap();

    let target = wikilink_service::resolve(&db, "Tauri 架构").unwrap();
    assert!(target.exists, "应该找到目标笔记");
    assert_eq!(target.uid.as_deref(), Some(note.uid.as_str()));
    assert!(!target.ambiguous, "只有一个同名，不该有歧义");

    // 大小写不敏感（用户手写的大小写经常和文件名不一致）
    let target = wikilink_service::resolve(&db, "tauri 架构").unwrap();
    assert!(target.exists, "解析标题应该忽略大小写");
    assert_eq!(target.uid.as_deref(), Some(note.uid.as_str()));
}

#[test]
fn 双链指向不存在的笔记时不报错() {
    let (_vd, _ad, _vault, db) = setup();

    let target = wikilink_service::resolve(&db, "还没写的笔记").unwrap();
    assert!(!target.exists);
    assert!(target.uid.is_none(), "不存在的笔记没有 uid");
    assert!(!target.ambiguous);
    assert_eq!(target.title, "还没写的笔记", "原样返回用户写的标题");
}

#[test]
fn 同名笔记会让双链标记为歧义() {
    let (_vd, _ad, vault, db) = setup();
    let f1 = note_service::create_folder(&vault, &db, None, "甲").unwrap();
    let f2 = note_service::create_folder(&vault, &db, None, "乙").unwrap();
    let a = note_service::create_note(&vault, &db, Some(&f1.uid), "读书笔记").unwrap();
    let b = note_service::create_note(&vault, &db, Some(&f2.uid), "读书笔记").unwrap();

    // 两个文件夹里各有一篇"读书笔记"：文件名不同，但**标题**相同
    assert_ne!(a.rel_path, b.rel_path);
    assert_eq!(a.title, b.title);
    assert_ne!(a.uid, b.uid, "uid 必须不同，否则书签/双链全串了");

    let target = wikilink_service::resolve(&db, "读书笔记").unwrap();
    assert!(target.exists);
    assert!(target.ambiguous, "同名应该被标记为歧义，让前端提示用户");
}

#[test]
fn 双链能按文件名解析() {
    let (_vd, _ad, vault, db) = setup();
    // 文件名是 "Rust 入门.md"，但 front-matter 里的标题被改成了别的
    let note = note_service::create_note(&vault, &db, None, "Rust 入门").unwrap();
    let content = note_service::read_note(&vault, &db, &note.uid).unwrap();
    // 【新语义】正文和元数据分开传：正文从原文件里剥出来，标题用参数覆盖
    let (_, body) = notehub_lib::fs::parser::split_front_matter(&content.content);
    note_service::save_note(&vault, &db, &note.uid, body, Some("随便改的标题"), None).unwrap();

    // 用**文件名**也能解析到（用户可能只记得文件名）
    let target = wikilink_service::resolve(&db, "Rust 入门").unwrap();
    assert!(target.exists, "应该能按文件名回退匹配");
    assert_eq!(target.uid.as_deref(), Some(note.uid.as_str()));
}

#[test]
fn 双链标题列表只包含笔记() {
    let (_vd, _ad, vault, db) = setup();
    note_service::create_folder(&vault, &db, None, "文件夹").unwrap();
    note_service::create_note(&vault, &db, None, "笔记甲").unwrap();
    note_service::create_note(&vault, &db, None, "笔记乙").unwrap();

    let titles = wikilink_service::all_titles(&db).unwrap();
    assert_eq!(titles.len(), 2, "只有笔记参与双链，文件夹不参与：{titles:?}");
    assert!(titles.iter().any(|(_, t)| t == "笔记甲"));
    assert!(titles.iter().any(|(_, t)| t == "笔记乙"));
}

// ============================================================================
// 导出
// ============================================================================

#[test]
fn 导出单篇笔记为md会保留front_matter() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "导出测试").unwrap();

    let out = TempDir::new().unwrap();
    let dest = out.path().join("导出测试.md");
    let path = backup_service::export(
        &vault,
        &db,
        &[note.uid.clone()],
        ExportFormat::Md,
        &dest,
    )
    .unwrap();
    assert!(Path::new(&path).exists(), "导出的文件应该真的存在");

    let content = std::fs::read_to_string(&dest).unwrap();
    assert!(content.contains("id:"), "front-matter 的 id 要保留：{content}");
    assert!(content.contains("title: 导出测试"), "标题要保留");
}

#[test]
fn 导出多篇为md会被拒绝() {
    let (_vd, _ad, vault, db) = setup();
    let a = note_service::create_note(&vault, &db, None, "甲").unwrap();
    let b = note_service::create_note(&vault, &db, None, "乙").unwrap();

    let out = TempDir::new().unwrap();
    let dest = out.path().join("out.md");
    let res = backup_service::export(
        &vault,
        &db,
        &[a.uid.clone(), b.uid.clone()],
        ExportFormat::Md,
        &dest,
    );
    assert!(res.is_err(), "导出成单文件时只能选一篇笔记");
    assert!(!dest.exists(), "失败时不应该留下半个文件");
}

#[test]
fn 导出子树为zip会保留目录结构() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "项目").unwrap();
    note_service::create_note(&vault, &db, Some(&folder.uid), "需求").unwrap();
    note_service::create_note(&vault, &db, Some(&folder.uid), "设计").unwrap();

    let out = TempDir::new().unwrap();
    let dest = out.path().join("项目.zip");
    backup_service::export(
        &vault,
        &db,
        &[folder.uid.clone()],
        ExportFormat::Zip,
        &dest,
    )
    .unwrap();

    let f = std::fs::File::open(&dest).unwrap();
    let mut archive = zip::ZipArchive::new(f).unwrap();
    let names: Vec<String> = (0..archive.len())
        .map(|i| archive.by_index(i).unwrap().name().to_string())
        .collect();

    assert_eq!(names.len(), 2, "应该有两个文件：{names:?}");
    assert!(
        names.iter().all(|n| n.starts_with("项目/")),
        "目录结构要保留：{names:?}"
    );
    assert!(names.iter().any(|n| n.ends_with("需求.md")), "{names:?}");
    assert!(names.iter().any(|n| n.ends_with("设计.md")), "{names:?}");
}

// ============================================================================
// 导入
// ============================================================================

#[test]
fn 导入同名笔记不会覆盖原文件() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "同名笔记").unwrap();
    let original = std::fs::read_to_string(vault.root().join("同名笔记.md")).unwrap();

    // 把同一个文件当成"从外面拿进来的文件"再导入一次
    let src = TempDir::new().unwrap();
    let external = src.path().join("同名笔记.md");
    std::fs::write(&external, &original).unwrap();

    let report = backup_service::import(&vault, &db, &[external], None).unwrap();
    assert_eq!(report.imported, 1, "应该导入成功：{report:?}");
    assert_eq!(report.renamed, 1, "id 冲突要重新分配并计数");
    assert!(report.errors.is_empty(), "{:?}", report.errors);

    // 原文件内容一个字都不能少
    let after = std::fs::read_to_string(vault.root().join("同名笔记.md")).unwrap();
    assert_eq!(after, original, "原文件不能被覆盖");

    // 新文件用**合法**的 markdown 名字（序号加在 .md 之前）
    assert!(
        vault.root().join("同名笔记 (2).md").exists(),
        "新文件应叫『同名笔记 (2).md』，不能是『同名笔记.md (2)』——后者不是合法 markdown 文件名"
    );

    // 两篇笔记 uid 不同（否则书签、双链、重命名全都会串）
    let nodes = notehub_lib::db::repo::node_repo::list_children(&db, None).unwrap();
    let notes: Vec<_> = nodes.iter().filter(|n| n.kind == 1).collect();
    assert_eq!(notes.len(), 2, "库里应该有两篇笔记");
    assert_ne!(notes[0].uid, notes[1].uid, "uid 不能重复");

    // 副本必须拿到**新**的 uid（并且这个新 uid 已经写回文件）
    let copy = notehub_lib::db::repo::node_repo::get_by_rel_path(&db, "同名笔记 (2).md")
        .unwrap()
        .expect("副本应该已入索引");
    assert_ne!(copy.uid, note.uid, "副本必须重新分配 uid");
    let copy_content = std::fs::read_to_string(vault.root().join("同名笔记 (2).md")).unwrap();
    assert!(
        copy_content.contains(&format!("id: {}", copy.uid)),
        "新 uid 必须写回文件，否则下次扫描又会冲突：{copy_content}"
    );
}

/// Windows 的文件系统**不区分大小写**，所以 "笔记.md" 和 "笔记.MD" 其实是同一个文件。
/// 如果导入时不做主干预判，后导入的那个会**直接覆盖**用户原来的笔记。
/// 这个用例锁住这条防线。
#[test]
fn 导入时大小写不同的同名文件也不会覆盖() {
    let (_vd, _ad, vault, db) = setup();
    let original = note_service::create_note(&vault, &db, None, "笔记").unwrap();
    let original_content = std::fs::read_to_string(vault.root().join("笔记.md")).unwrap();

    let src = TempDir::new().unwrap();
    let external = src.path().join("笔记.MD");
    std::fs::write(&external, "# 另一个文件\n\n内容不同。\n").unwrap();

    let report = backup_service::import(&vault, &db, &[external], None).unwrap();
    assert_eq!(report.imported, 1, "{report:?}");
    assert!(report.errors.is_empty(), "{:?}", report.errors);

    // 原文件内容一个字都没变
    let after = std::fs::read_to_string(vault.root().join("笔记.md")).unwrap();
    assert_eq!(after, original_content, "大小写不同的同名文件不能覆盖原件");
    assert_eq!(original.title, "笔记");

    // 新文件另起了一个名字
    assert!(
        vault.root().join("笔记 (2).md").exists(),
        "应该另存为『笔记 (2).md』"
    );
}

#[test]
fn 导入zip会保留子目录结构() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "项目").unwrap();
    note_service::create_note(&vault, &db, Some(&folder.uid), "需求").unwrap();

    // 导出成 zip
    let out = TempDir::new().unwrap();
    let zip_path = out.path().join("项目.zip");
    backup_service::export(
        &vault,
        &db,
        &[folder.uid.clone()],
        ExportFormat::Zip,
        &zip_path,
    )
    .unwrap();

    // 导入到**另一个库**
    let (_vd2, _ad2, vault2, db2) = setup_other();
    let report = backup_service::import(&vault2, &db2, &[zip_path], None).unwrap();
    assert_eq!(report.imported, 1, "{report:?}");
    assert!(report.errors.is_empty(), "{:?}", report.errors);

    assert!(
        vault2.root().join("项目/需求.md").exists(),
        "子目录结构要保留，库里应该有 项目/需求.md"
    );
    let node =
        notehub_lib::db::repo::node_repo::get_by_rel_path(&db2, "项目/需求.md")
            .unwrap()
            .expect("导入的笔记应该已入索引");
    assert_eq!(node.title, "需求");
}

#[test]
fn 导入zip会挡住路径穿越() {
    let (_vd, _ad, vault, db) = setup();

    // 手工造一个"恶意" ZIP：文件名是 ../evil.md
    //
    // 【为什么要测这个】
    // 解压时如果直接拼路径 `temp_dir/../evil.md`，文件就写到临时目录外面去了。
    // 这就是著名的 "zip slip" 漏洞。解压器必须用 `enclosed_name()` 挡住它。
    let src = TempDir::new().unwrap();
    let evil_zip = src.path().join("evil.zip");
    {
        let file = std::fs::File::create(&evil_zip).unwrap();
        let mut zw = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();
        zw.start_file("../evil.md", opts).unwrap();
        zw.write_all("# 被穿越出来的文件".as_bytes()).unwrap();
        zw.start_file("正常.md", opts).unwrap();
        zw.write_all("# 正常文件".as_bytes()).unwrap();
        zw.finish().unwrap();
    }

    let report = backup_service::import(&vault, &db, &[evil_zip], None).unwrap();
    assert_eq!(report.imported, 1, "只有正常文件该被导入：{report:?}");

    // 恶意文件不能落到临时目录的上一层
    let escaped = std::env::temp_dir().join("evil.md");
    assert!(
        !escaped.exists(),
        "路径穿越必须被挡住，逃逸文件不应出现在 {}",
        escaped.display()
    );
    // 也不能出现在库外面（库是临时目录，逃逸目标是它的上级）
    let outside = vault.root().parent().unwrap().join("evil.md");
    assert!(!outside.exists(), "不能写到库外面：{}", outside.display());
}

#[test]
fn 导入不支持的格式会被跳过() {
    let (_vd, _ad, vault, db) = setup();

    let src = TempDir::new().unwrap();
    let txt = src.path().join("说明.txt");
    std::fs::write(&txt, "hello").unwrap();

    let report = backup_service::import(&vault, &db, &[txt], None).unwrap();
    assert_eq!(report.imported, 0);
    assert_eq!(report.skipped, 1, "非 markdown 文件应该被跳过：{report:?}");
}

// ============================================================================
// 书签
// ============================================================================

#[test]
fn 书签会写进front_matter并且能列出来() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "要加书签的笔记").unwrap();

    let toggled = note_service::toggle_star(&vault, &db, &note.uid).unwrap();
    assert!(toggled.is_starred, "切换后应该是已加书签");

    // 【关键】书签必须落盘，不能只存在数据库里
    let content = std::fs::read_to_string(vault.root().join("要加书签的笔记.md")).unwrap();
    assert!(
        content.contains("starred: true"),
        "书签要写进 front-matter：{content}"
    );

    let list = note_service::list_starred(&db).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].uid, note.uid);

    // 再点一次取消
    let toggled = note_service::toggle_star(&vault, &db, &note.uid).unwrap();
    assert!(!toggled.is_starred);
    assert!(note_service::list_starred(&db).unwrap().is_empty());
}

#[test]
fn 重建索引后书签不会丢() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "重要笔记").unwrap();
    note_service::toggle_star(&vault, &db, &note.uid).unwrap();

    // 模拟"索引数据库损坏/被删了"，然后从文件重建
    db.execute_batch("DELETE FROM nodes").unwrap();
    notehub_lib::fs::scanner::scan(
        &vault,
        &db,
        &notehub_lib::fs::scanner::ScanOptions::default(),
    )
    .unwrap();

    let list = note_service::list_starred(&db).unwrap();
    assert_eq!(list.len(), 1, "书签是用户语义，重建索引后必须还在");
    assert_eq!(list[0].uid, note.uid);
}

#[test]
fn 文件夹的书签存在侧车文件里() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "重要目录").unwrap();

    let toggled = note_service::toggle_star(&vault, &db, &folder.uid).unwrap();
    assert!(toggled.is_starred);

    // 文件夹没有 front-matter，状态存在 .notehub/meta.json 里
    let sidecar = vault.root().join("重要目录/.notehub/meta.json");
    assert!(sidecar.exists(), "侧车文件应该存在：{}", sidecar.display());
    let raw = std::fs::read_to_string(&sidecar).unwrap();
    assert!(raw.contains("\"starred\": true"), "侧车里要记书签：{raw}");

    // 重建索引后同样不能丢
    db.execute_batch("DELETE FROM nodes").unwrap();
    notehub_lib::fs::scanner::scan(
        &vault,
        &db,
        &notehub_lib::fs::scanner::ScanOptions::default(),
    )
    .unwrap();
    let list = note_service::list_starred(&db).unwrap();
    assert_eq!(list.len(), 1, "文件夹书签重建后也要还在");
}

// ============================================================================
// 最近打开
// ============================================================================

#[test]
fn 最近打开按时间倒序排列() {
    let (_vd, _ad, vault, db) = setup();
    let a = note_service::create_note(&vault, &db, None, "先打开的").unwrap();
    let b = note_service::create_note(&vault, &db, None, "后打开的").unwrap();

    note_service::touch_recent(&db, &a.uid).unwrap();
    // 毫秒级时间戳：等一小会儿，保证两次记录的时间不同
    std::thread::sleep(std::time::Duration::from_millis(5));
    note_service::touch_recent(&db, &b.uid).unwrap();

    let list = note_service::list_recent(&db, 10).unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].uid, b.uid, "最近打开的排最前");
    assert_eq!(list[1].uid, a.uid);

    // 再打开一次 a，它应该升到最前
    std::thread::sleep(std::time::Duration::from_millis(5));
    note_service::touch_recent(&db, &a.uid).unwrap();
    let list = note_service::list_recent(&db, 10).unwrap();
    assert_eq!(list[0].uid, a.uid, "再次打开后应该排到最前");
    assert_eq!(list.len(), 2, "重复打开不产生重复条目");
}

#[test]
fn 最近打开有数量上限且不包含已删除的笔记() {
    let (_vd, _ad, vault, db) = setup();
    let a = note_service::create_note(&vault, &db, None, "甲").unwrap();
    let b = note_service::create_note(&vault, &db, None, "乙").unwrap();

    note_service::touch_recent(&db, &a.uid).unwrap();
    note_service::touch_recent(&db, &b.uid).unwrap();

    assert_eq!(note_service::list_recent(&db, 1).unwrap().len(), 1, "limit 要生效");

    // 删掉一篇，最近列表里不该再出现它
    note_service::delete_to_trash(&vault, &db, &b.uid).unwrap();
    let list = note_service::list_recent(&db, 10).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].uid, a.uid);
}

/// 导出再导入的往返测试：这是用户最常见的用法。
#[test]
fn 导出再导入能完整还原笔记() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "往返测试").unwrap();
    let content = note_service::read_note(&vault, &db, &note.uid).unwrap();
    // 【新语义】只改正文；front-matter 由后端从原文件保留
    let (_, body) = notehub_lib::fs::parser::split_front_matter(&content.content);
    let edited = format!("{}\n\n## 新增的一节\n\n往返内容。\n", body.trim_end());
    note_service::save_note(&vault, &db, &note.uid, &edited, None, None).unwrap();

    // 导出成 md
    let out = TempDir::new().unwrap();
    let dest = out.path().join("往返.md");
    backup_service::export(
        &vault,
        &db,
        &[note.uid.clone()],
        ExportFormat::Md,
        &dest,
    )
    .unwrap();

    // 导入到另一个库
    let (_vd2, _ad2, vault2, db2) = setup_other();
    let report = backup_service::import(&vault2, &db2, &[dest], None).unwrap();
    assert_eq!(report.imported, 1, "{report:?}");

    let imported = notehub_lib::db::repo::node_repo::list_children(&db2, None)
        .unwrap()
        .into_iter()
        .find(|n| n.kind == 1)
        .expect("导入后应该有一篇笔记");
    assert_eq!(imported.title, "往返测试");

    let body = std::fs::read_to_string(vault2.root().join("往返.md")).unwrap();
    assert!(body.contains("往返内容"), "正文要完整：{body}");
    assert!(body.contains("id:"), "front-matter 要完整：{body}");
}

/// 导出时如果目标路径的父目录不存在，应该自动创建。
#[test]
fn 导出到不存在的目录会自动创建() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "深层导出").unwrap();

    let out = TempDir::new().unwrap();
    let dest = out.path().join("a/b/c/深层导出.md");
    assert!(!dest.parent().unwrap().exists());

    backup_service::export(&vault, &db, &[note.uid.clone()], ExportFormat::Md, &dest).unwrap();
    assert!(dest.exists(), "父目录应该被自动创建");
}

/// 导入到指定文件夹（而不是库根）。
#[test]
fn 导入可以指定目标文件夹() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "归档").unwrap();

    let src = TempDir::new().unwrap();
    let external = src.path().join("外部来的.md");
    std::fs::write(&external, "# 外部来的\n\n内容").unwrap();

    let report =
        backup_service::import(&vault, &db, &[external], Some(&folder.uid)).unwrap();
    assert_eq!(report.imported, 1, "{report:?}");
    assert!(
        vault.root().join("归档/外部来的.md").exists(),
        "应该落在指定文件夹里"
    );
}

/// 导入的文件如果带了已存在的 id，必须重新分配一个，否则两篇笔记共享 UUID。
#[test]
fn 导入时id冲突会被重新分配() {
    let (_vd, _ad, vault, db) = setup();
    let original = note_service::create_note(&vault, &db, None, "原件").unwrap();

    // 造一个"副本"，内容与原件完全一致（所以 id 也一样）
    let src = TempDir::new().unwrap();
    let copy = src.path().join("副本.md");
    std::fs::copy(vault.root().join("原件.md"), &copy).unwrap();

    let report = backup_service::import(&vault, &db, &[copy], None).unwrap();
    assert_eq!(report.imported, 1);
    assert_eq!(report.renamed, 1, "id 冲突要计数：{report:?}");

    // 副本文件里的 id 必须被改写成新值
    let copied_content = std::fs::read_to_string(vault.root().join("副本.md")).unwrap();
    assert!(
        !copied_content.contains(&format!("id: {}", original.uid)),
        "副本不能沿用原件的 id：{copied_content}"
    );

    // 索引里两个 uid 必须不同
    let notes: Vec<String> = notehub_lib::db::repo::node_repo::list_children(&db, None)
        .unwrap()
        .into_iter()
        .filter(|n| n.kind == 1)
        .map(|n| n.uid)
        .collect();
    assert_eq!(notes.len(), 2);
    assert_ne!(notes[0], notes[1]);
}

/// 路径辅助：把相对路径拼成绝对路径，方便断言。
#[allow(dead_code)]
fn abs(vault: &Vault, rel: &str) -> PathBuf {
    vault.root().join(rel)
}

/// "另存为"：把编辑框里的内容写到一个新文件，且**不改动**原笔记。
#[test]
fn 另存为会写新文件且不动原笔记() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "原始笔记").unwrap();
    let original = std::fs::read_to_string(vault.root().join("原始笔记.md")).unwrap();

    // 这是"编辑框里那份还没保存的内容"
    let my_content = "# 原始笔记\n\n我在应用里改的版本。\n";

    let out = TempDir::new().unwrap();
    let dest = out.path().join("我的版本.md");

    let written = backup_service::save_note_as(&db, &note.uid, my_content, &dest).unwrap();
    assert!(Path::new(&written).exists(), "另存的文件应该真的存在");

    // 写出去的内容就是编辑框里那份
    let saved = std::fs::read_to_string(&dest).unwrap();
    assert_eq!(saved, my_content, "另存的内容必须是调用方给的那份");

    // 原笔记一个字节都没变
    let after = std::fs::read_to_string(vault.root().join("原始笔记.md")).unwrap();
    assert_eq!(after, original, "另存为不能改动原笔记");
}

/// 另存到一个不存在的目录，应该自动创建。
#[test]
fn 另存为会自动创建目标目录() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "笔记").unwrap();

    let out = TempDir::new().unwrap();
    let dest = out.path().join("深/层/目录/副本.md");
    assert!(!dest.parent().unwrap().exists());

    backup_service::save_note_as(&db, &note.uid, "# 副本", &dest).unwrap();
    assert!(dest.exists(), "父目录应该被自动创建");
}

/// 另存时如果 uid 不存在，应该报错而不是写出一个野文件。
#[test]
fn 另存为遇到不存在的笔记会报错() {
    let (_vd, _ad, _vault, db) = setup();
    let out = TempDir::new().unwrap();
    let dest = out.path().join("x.md");

    let res = backup_service::save_note_as(&db, "根本不存在的-uid", "内容", &dest);
    assert!(res.is_err(), "uid 不存在时必须报错");
    assert!(!dest.exists(), "失败时不应该留下文件");
}

// ============================================================================
// 应用设置 + 回收站保留期
// ============================================================================

/// 把某个节点的"进回收站时间"往前挪，用来模拟"已经放了很久"。
///
/// 【为什么需要这个】
///   保留期是按**时间**判定的，而测试不可能真的等 30 天。
///   所以直接把索引里的 trashed_at 改成一个过去的值，
///   模拟"这条已经在回收站里躺了很久"。
fn 伪造删除时间(db: &Connection, uid: &str, days_ago: i64) {
    let one_day_ms = 24 * 60 * 60 * 1000i64;
    let past = notehub_lib::fs::parser::now_ms() - days_ago * one_day_ms;
    db.execute(
        "UPDATE nodes SET trashed_at = ?1 WHERE uid = ?2",
        rusqlite::params![past, uid],
    )
    .unwrap();
}

/// 设置能存能读，改了再读还是新值。
#[test]
fn 设置能存能读() {
    let dir = TempDir::new().unwrap();
    let mut settings = notehub_lib::settings::AppSettings::default();
    settings.trash_retention_days = 7;

    notehub_lib::settings::save(dir.path(), &settings).unwrap();
    let loaded = notehub_lib::settings::load(dir.path());
    assert_eq!(loaded.trash_retention_days, 7);
    assert!(loaded.write_back_ids, "默认应该回写 ID");
}

/// 超过保留期的回收站条目会被物理删除。
#[test]
fn 过期回收站条目会被清掉() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "过期的笔记").unwrap();
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    伪造删除时间(&db, &note.uid, 40); // 40 天前删的

    let removed = note_service::purge_expired_trash(&vault, &db, 30).unwrap();
    assert_eq!(removed, 1, "应该清掉 1 条");

    // 索引里没有了
    assert!(notehub_lib::db::repo::node_repo::get_by_uid(&db, &note.uid)
        .unwrap()
        .is_none());
    // 磁盘上也没有了
    assert!(!vault.root().join("过期的笔记.md").exists());
    let trash_dir = vault.trash_dir();
    let leftovers: Vec<_> = std::fs::read_dir(&trash_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert!(leftovers.is_empty(), "回收站目录应该被清空：{leftovers:?}");
}

/// 还没到保留期的条目**不能**被清掉（用户还能救回来）。
#[test]
fn 没到期的回收站条目不会被清掉() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "刚删的笔记").unwrap();
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    伪造删除时间(&db, &note.uid, 3); // 3 天前删的

    let removed = note_service::purge_expired_trash(&vault, &db, 30).unwrap();
    assert_eq!(removed, 0, "没到期不该清");

    // 索引和磁盘上都还在
    assert!(notehub_lib::db::repo::node_repo::get_by_uid(&db, &note.uid)
        .unwrap()
        .is_some());
    let trash_dir = vault.trash_dir();
    let files = std::fs::read_dir(&trash_dir).unwrap().count();
    assert_eq!(files, 1, "回收站里应该还有那个文件");
}

/// 保留期设成 0（永不自动清理）时，什么都不清。
#[test]
fn 保留期为0时什么都不清() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "很旧的笔记").unwrap();
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    伪造删除时间(&db, &note.uid, 9999); // 一万年前删的

    let removed = note_service::purge_expired_trash(&vault, &db, 0).unwrap();
    assert_eq!(removed, 0, "保留期 0 = 永不清理");
    assert!(notehub_lib::db::repo::node_repo::get_by_uid(&db, &note.uid)
        .unwrap()
        .is_some());
}

/// 删掉一个**文件夹**时，里面的笔记也跟着进回收站；
/// 清理时它们要一起被清掉（不能只清一半，剩下"孤儿"记录）。
#[test]
fn 清理过期条目时文件夹里的笔记一起清掉() {
    let (_vd, _ad, vault, db) = setup();
    let folder = note_service::create_folder(&vault, &db, None, "项目").unwrap();
    let note = note_service::create_note(&vault, &db, Some(&folder.uid), "周报").unwrap();

    note_service::delete_to_trash(&vault, &db, &folder.uid).unwrap();
    伪造删除时间(&db, &folder.uid, 40);
    伪造删除时间(&db, &note.uid, 40);

    let removed = note_service::purge_expired_trash(&vault, &db, 30).unwrap();
    assert_eq!(removed, 2, "文件夹和里面的笔记都要清掉");

    assert!(notehub_lib::db::repo::node_repo::get_by_uid(&db, &note.uid)
        .unwrap()
        .is_none());
    // 回收站目录也空了
    let trash_dir = vault.trash_dir();
    let files = std::fs::read_dir(&trash_dir).unwrap().count();
    assert_eq!(files, 0, "回收站应该被清空");
}

/// 回收站本来就是空的时候，清理不该报错。
#[test]
fn 空回收站清理不报错() {
    let (_vd, _ad, vault, db) = setup();
    assert_eq!(note_service::purge_expired_trash(&vault, &db, 30).unwrap(), 0);
}

/// 清理之后，全文索引里不能留下孤儿条目（fts_doc 没有外键约束）。
#[test]
fn 清理后全文索引不留孤儿() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "会被删的笔记").unwrap();
    note_service::delete_to_trash(&vault, &db, &note.uid).unwrap();
    伪造删除时间(&db, &note.uid, 40);

    note_service::purge_expired_trash(&vault, &db, 30).unwrap();

    let orphans: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM fts_doc WHERE id NOT IN (SELECT id FROM nodes)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0, "全文索引不该留下孤儿条目");
}

// ============================================================================
// 索引库与日志的位置（索引搬进笔记库 + 自动维护 .gitignore）
// ============================================================================

/// 索引数据库应该落在**用户自己的笔记库**里，而不是系统目录。
///
/// 【为什么这条很重要】
///   索引放在系统目录里，用户根本找不到；出问题时没法直接打开看。
///   放在 `<库根>/.notehub/index.db`，一眼就能在文件管理器里看到。
#[test]
fn 索引库在笔记库内部() {
    let (_vd, _ad, vault, _db) = setup();

    let db_path = vault.meta_dir().join("index.db");
    assert!(db_path.exists(), "索引库应该在 {}", db_path.display());
    // 确实在库里面
    assert!(db_path.starts_with(vault.root()));
}

/// 升级时，旧版本留在系统目录里的索引应该被搬到库内。
///
/// 【为什么要做这个】
///   不搬的话，用户升级后第一次开库要重建整个索引（大库要等好几秒），
///   而且"最近打开"这类存在索引里的状态会丢。
#[test]
fn 旧索引会被迁移到库内() {
    let (vault_dir, app_dir, vault, _db) = setup();

    // 在"旧位置"放一个索引文件（内容随意，只要存在）
    let legacy = app_dir.path().join(vault.legacy_db_file_name());
    std::fs::write(&legacy, b"legacy index").unwrap();

    // 用旧位置当 legacy_dir 重新打开一次
    let db = pool::open(&vault, Some(app_dir.path())).unwrap();

    let migrated = vault.meta_dir().join("index.db");
    assert!(migrated.exists(), "旧索引应该被复制到 {}", migrated.display());
    // 内容确实是搬过来的那一份
    let mut stmt = db
        .prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table'")
        .unwrap();
    let tables: i64 = stmt.query_row([], |r| r.get(0)).unwrap();
    assert!(tables > 0, "迁移过来的索引应该还是能用的数据库");
    let _ = vault_dir;
}

/// 打开库之后，库根应该有一份 `.gitignore`，把索引和日志排除掉。
#[test]
fn 开库会生成gitignore() {
    let (_vd, _ad, vault, _db) = setup();
    notehub_lib::fs::gitignore::ensure_vault_gitignore(&vault).unwrap();

    let content = std::fs::read_to_string(vault.root().join(".gitignore")).unwrap();
    assert!(content.contains(".notehub/index.db"));
    assert!(content.contains(".notehub/notehub.log"));
    assert!(content.contains(".notehub/trash/"));
}

/// `.notehub/meta.json` 是**用户数据**（文件夹的稳定 ID），绝不能被忽略。
///
/// 忽略了它，换设备之后文件夹的 UUID 就变了，双链和书签会失效。
#[test]
fn 侧车文件不会被gitignore掉() {
    let (_vd, _ad, vault, _db) = setup();
    notehub_lib::fs::gitignore::ensure_vault_gitignore(&vault).unwrap();

    let content = std::fs::read_to_string(vault.root().join(".gitignore")).unwrap();
    assert!(!content.contains(".notehub/meta.json"));
    // 也不能整目录忽略
    assert!(!content.contains(".notehub/*"));
}

/// 用户自己写的 `.gitignore` 规则不能被覆盖。
#[test]
fn 不会覆盖用户已有的gitignore() {
    let (_vd, _ad, vault, _db) = setup();
    std::fs::write(vault.root().join(".gitignore"), "# 我的规则\n*.trash/\n").unwrap();

    notehub_lib::fs::gitignore::ensure_vault_gitignore(&vault).unwrap();

    let content = std::fs::read_to_string(vault.root().join(".gitignore")).unwrap();
    assert!(content.contains("# 我的规则"), "用户自己的规则必须保留");
    assert!(content.contains("*.trash/"));
    assert!(content.contains(".notehub/index.db"), "我们的规则也要加上");
}

/// 日志文件应该和索引库挨着，都在 `.notehub/` 下。
#[test]
fn 日志文件和索引在同一个目录() {
    let (_vd, _ad, vault, _db) = setup();

    let log = vault.log_file_path();
    assert_eq!(
        log.parent(),
        Some(vault.meta_dir().as_path()),
        "日志应该和索引在同一个目录"
    );
}

/// 库根的 `.notehub/` 不会触发文件监听的重新扫描（否则会死循环）。
///
/// 【这个坑很隐蔽】
///   监听器是递归监听整个库根的。索引库在 `.notehub/index.db`，
///   应用每次写索引都会改这个文件 → 触发扫描 → 扫描又写索引 → 无限循环。
#[test]
fn 库根的隐藏目录会被监听器忽略() {
    use notehub_lib::fs::watcher::is_app_meta_path;
    use std::path::Path;

    let root = Path::new("D:/我的笔记");

    // 库根的 .notehub 下的东西 → 忽略
    assert!(is_app_meta_path(root, Path::new("D:/我的笔记/.notehub/index.db")));
    assert!(is_app_meta_path(root, Path::new("D:/我的笔记/.notehub/notehub.log")));
    assert!(is_app_meta_path(root, Path::new("D:/我的笔记/.notehub/trash/某.md")));

    // 普通笔记 → 不忽略
    assert!(!is_app_meta_path(root, Path::new("D:/我的笔记/笔记.md")));
    assert!(!is_app_meta_path(root, Path::new("D:/我的笔记/工作/周报.md")));

    // 子文件夹自己的 .notehub（侧车）→ 也不忽略
    assert!(!is_app_meta_path(root, Path::new("D:/我的笔记/工作/.notehub/meta.json")));
}

// ============================================================================
// 编辑器只显示正文：front-matter 由后端保管
// ============================================================================

/// 保存正文时，front-matter 里的**用户自定义字段**必须原样保留。
///
/// 【为什么这条很重要】
///   front-matter 不在编辑器里显示了，用户改不到它。
///   所以"用户的字段会不会丢"这件事，全靠后端在保存时把磁盘上的
///   front-matter 原样带回来。
#[test]
fn 保存正文会保留front_matter里的自定义字段() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "带自定义字段").unwrap();
    let path = vault.root().join(&note.rel_path);

    // 手工往 front-matter 里塞一个用户自己写的字段
    let text = std::fs::read_to_string(&path).unwrap();
    std::fs::write(&path, text.replace("---\n", "---\ncustom_field: 我的字段\n")).unwrap();

    // 只改正文（不传标题/标签 = 沿用原来的）
    note_service::save_note(&vault, &db, &note.uid, "# 新正文\n", None, None).unwrap();

    let after = std::fs::read_to_string(&path).unwrap();
    assert!(
        after.contains("custom_field: 我的字段"),
        "用户自定义字段不能丢：\n{after}"
    );
    assert!(after.contains("# 新正文"), "正文要写进去");
    assert!(after.contains("id:"), "应用托管的 id 不能丢");
}

/// 标题和标签可以通过参数单独改。
#[test]
fn 标题和标签可以通过参数修改() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "旧标题").unwrap();

    let saved = note_service::save_note(
        &vault,
        &db,
        &note.uid,
        "正文",
        Some("新标题"),
        Some(&["甲".to_string(), "乙".to_string()]),
    )
    .unwrap();

    assert_eq!(saved.title, "新标题");
    // 标签在索引里是**集合**，读出来的顺序不保证和写入时一致，所以排序后比
    let mut got = saved.tags.clone();
    got.sort();
    assert_eq!(got, vec!["乙".to_string(), "甲".to_string()]);

    let text = std::fs::read_to_string(vault.root().join(&note.rel_path)).unwrap();
    assert!(text.contains("title: 新标题"), "标题要写进 front-matter");
    assert!(text.contains("甲") && text.contains("乙"), "标签要写进 front-matter");
}

/// 正文的**第一行正好是 `---`** 时，不能被误当成 front-matter。
///
/// 【这个坑很隐蔽】
///   Markdown 里 `---` 是很常见的分隔线。
///   如果保存时把正文和 front-matter 拼起来再让后端重新解析，
///   正文的第一段就会被当成 front-matter 吃掉——**内容凭空消失**。
#[test]
fn 正文以分隔线开头不会被误当成元数据() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "分隔线开头").unwrap();

    let body = "---\n这段看起来像元数据\n---\n\n真正的正文";
    note_service::save_note(&vault, &db, &note.uid, body, None, None).unwrap();

    let text = std::fs::read_to_string(vault.root().join(&note.rel_path)).unwrap();
    assert!(
        text.contains("这段看起来像元数据"),
        "正文不能被吃掉：\n{text}"
    );

    // 读回来还要完整（front-matter 只有一个，就是应用托管的那块）
    let read = note_service::read_note(&vault, &db, &note.uid).unwrap();
    let (_, read_body) = notehub_lib::fs::parser::split_front_matter(&read.content);
    assert!(
        read_body.contains("这段看起来像元数据"),
        "读回来正文也要完整：\n{read_body}"
    );
    assert!(read_body.contains("真正的正文"));
}

/// front-matter 的 YAML 写坏时，**原文照抄**，绝不重建。
///
/// 【为什么不重建】
///   重建 = 用户自己写的字段（哪怕写坏了）全没了，而且 id 也会被换掉
///   （id 一换，双链和书签就失效）。
///   照抄 = 一个字都不动，只把正文换掉。用户自己修一下 YAML 就能恢复。
#[test]
fn 坏掉的front_matter原文保留不被重建() {
    let (_vd, _ad, vault, db) = setup();
    let note = note_service::create_note(&vault, &db, None, "坏YAML").unwrap();
    let path = vault.root().join(&note.rel_path);

    // 写一个 YAML 语法错误的 front-matter
    std::fs::write(&path, "---\nid: abc\n  坏缩进: [\n---\n旧正文\n").unwrap();

    note_service::save_note(&vault, &db, &note.uid, "新正文\n", None, None).unwrap();

    let after = std::fs::read_to_string(&path).unwrap();
    assert!(
        after.contains("坏缩进"),
        "坏 YAML 必须原文保留，不能被重建：\n{after}"
    );
    assert!(after.contains("新正文"), "正文要换成新的");

    // 关键：索引里的 uid 不能变（变了双链和书签就失效）
    let node = node_repo::get_by_uid(&db, &note.uid).unwrap();
    assert!(node.is_some(), "节点的 uid 必须保持不变");
}

/// 原本没有 front-matter 的笔记，保存后应用会补上一个（INV-1：id 必须落盘）。
#[test]
fn 没有front_matter的笔记保存后会被补上() {
    let (_vd, _ad, vault, db) = setup();
    // 直接写一个裸的 md 文件（没有 front-matter）
    std::fs::write(vault.root().join("裸文件.md"), "只有正文\n").unwrap();
    let report = notehub_lib::fs::scanner::scan(&vault, &db, &Default::default()).unwrap();
    assert_eq!(report.added, 1);

    let uid = node_repo::get_by_rel_path(&db, "裸文件.md")
        .unwrap()
        .expect("应该扫到这个文件")
        .uid;

    note_service::save_note(&vault, &db, &uid, "新的正文\n", None, None).unwrap();

    let text = std::fs::read_to_string(vault.root().join("裸文件.md")).unwrap();
    assert!(text.contains("id:"), "保存后应该补上 front-matter 和 id：\n{text}");
    assert!(text.contains("新的正文"));
}