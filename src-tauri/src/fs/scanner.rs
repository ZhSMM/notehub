//! 扫描器：把**文件系统的真实状态**同步进索引数据库。
//!
//! 【在架构中的位置】`fs` 层与 `db` 层之间的桥梁。索引数据库是**派生数据**，
//! 这个文件负责让派生数据重新追上真实数据。
//!
//! 【核心矛盾】文件系统是唯一数据源，但 UI 需要一个能快速查询的树和全文索引。
//! 解决办法就是"定期对账"：扫一遍磁盘，把数据库改到和磁盘一致。
//!
//! 【性能关键：快速路径】
//! 如果对每个文件都读取全文算哈希，几千个文件就是几千次磁盘 IO。
//! 所以先比较 (修改时间, 文件大小) —— 两者都没变就直接跳过，不读文件。
//! 只有真正可能改动的文件才会被读取和解析。
//!
//! 【ID 策略】见 DESIGN.md §D2：
//! - 笔记的 ID 存在 front-matter 的 `id:` 字段里；
//! - 文件夹的 ID 存在文件夹内的 `.notehub/meta.json` 侧车文件里；
//! - 外部新建的节点（用户用别的编辑器建的）在首次扫描时**回写** ID，
//!   这样 ID 才能在重命名/移动后依然稳定。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use walkdir::WalkDir;

use crate::db::repo::node_repo::{self, NewNode};
use crate::error::AppResult;
use crate::fs::atomic;
use crate::fs::parser;
use crate::fs::vault::{META_DIR, Vault, is_markdown, should_ignore};
use crate::models::{NodeKind, NodeRow, fm_to_json};

/// 扫描选项。
#[derive(Debug, Clone)]
pub struct ScanOptions {
    /// 是否把 UUID 回写进用户的文件（front-matter / 侧车文件）。
    ///
    /// 关掉之后，外部新建的节点只能用路径标识，重命名会导致引用失效。
    pub write_back_ids: bool,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            write_back_ids: true,
        }
    }
}

/// 扫描结果报告。
#[derive(Debug, Clone, Default)]
pub struct ScanReport {
    pub scanned: u32,
    pub added: u32,
    pub updated: u32,
    pub removed: u32,
}

/// 扫描整个笔记库并同步索引。
pub fn scan(vault: &Vault, db: &Connection, opts: &ScanOptions) -> AppResult<ScanReport> {
    let mut report = ScanReport::default();

    let mut dirs: Vec<(String, PathBuf)> = Vec::new();
    let mut notes: Vec<(String, PathBuf)> = Vec::new();

    // filter_entry 可以在**进入目录之前**就整棵子树跳过，比走到里面再判断高效。
    for entry in WalkDir::new(vault.root())
        .min_depth(1)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy().to_string();
            !should_ignore(&name, e.file_type().is_dir())
        })
    {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                // 某个文件读不了（比如被别的程序独占）不应让整个扫描失败
                tracing::warn!("扫描时跳过条目：{e}");
                continue;
            }
        };
        let Some(rel) = rel_of(vault, entry.path()) else {
            continue;
        };
        if entry.file_type().is_dir() {
            dirs.push((rel, entry.path().to_path_buf()));
        } else if is_markdown(entry.path()) {
            notes.push((rel, entry.path().to_path_buf()));
        }
    }

    let mut seen: HashSet<String> = HashSet::new();

    // 先处理目录：保证父目录先进库，子目录的外键才有得指
    for (rel, abs) in &dirs {
        seen.insert(rel.clone());
        sync_folder(db, rel, abs, opts, &mut report)?;
    }
    // 再处理笔记
    for (rel, abs) in &notes {
        seen.insert(rel.clone());
        sync_note(db, rel, abs, opts, &mut report)?;
    }

    // 最后清理：磁盘上已经没了的节点要从索引里删掉
    for node in node_repo::list_all_including_trashed(db)? {
        if node.trashed_at.is_some() {
            // 回收站里的节点物理上在 .notehub/trash 下，扫描器看不到，跳过
            continue;
        }
        if !seen.contains(&node.rel_path) {
            node_repo::delete_by_uid(db, &node.uid)?;
            report.removed += 1;
        }
    }

    report.scanned = notes.len() as u32 + dirs.len() as u32;
    Ok(report)
}

/// 把绝对路径转成库内相对路径（正斜杠）。
fn rel_of(vault: &Vault, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(vault.root()).ok()?;
    Some(
        rel.components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/"),
    )
}

/// 找出某个相对路径的父节点 uid。
fn parent_uid_of(db: &Connection, rel: &str) -> AppResult<Option<String>> {
    let Some(parent_rel) = rel.rsplit_once('/').map(|(p, _)| p) else {
        // 顶层节点的父节点是 None（库根本身不是一个节点）
        return Ok(None);
    };
    Ok(node_repo::get_by_rel_path(db, parent_rel)?.map(|n| n.uid))
}

/// 同步一个文件夹节点。
fn sync_folder(
    db: &Connection,
    rel: &str,
    abs: &Path,
    opts: &ScanOptions,
    report: &mut ScanReport,
) -> AppResult<()> {
    let existing = node_repo::get_by_rel_path(db, rel)?;
    if existing.is_some() {
        return Ok(()); // 文件夹的元数据很少变化，标题就是目录名
    }

    // 文件夹的 ID 来自侧车文件；没有就生成一个新的并写回
    let (uid, starred) = read_sidecar(abs).unwrap_or_else(|| (uuid::Uuid::now_v7().to_string(), false));
    if opts.write_back_ids {
        write_sidecar(abs, &uid, starred)?;
    }

    let title = abs
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| rel.to_string());
    let now = parser::now_ms();
    let parent_uid = parent_uid_of(db, rel)?;
    // 先算好排序号：结构体字面量里 parent_uid 会被移动走，
    // 后面就没法再借用了
    let sort_order = node_repo::next_sort_order(db, parent_uid.as_deref())?;

    node_repo::insert_node(
        db,
        &NewNode {
            uid: uid.clone(),
            parent_uid,
            kind: NodeKind::Folder,
            title,
            slug: abs
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default(),
            rel_path: rel.to_string(),
            sort_order,
            created_at: now,
            updated_at: now,
            content_hash: None,
            body_len: 0,
            file_mtime: 0,
            file_size: 0,
            fm_json: None,
        },
    )?;
    // 书签也要落进索引（真正的来源是侧车文件，这里只是同步一份到数据库）
    node_repo::set_starred(db, &uid, starred)?;
    report.added += 1;
    Ok(())
}

/// 同步一篇笔记。
fn sync_note(
    db: &Connection,
    rel: &str,
    abs: &Path,
    opts: &ScanOptions,
    report: &mut ScanReport,
) -> AppResult<()> {
    let meta = std::fs::metadata(abs)?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let size = meta.len() as i64;

    let existing = node_repo::get_by_rel_path(db, rel)?;

    // ---- 快速路径：修改时间和大小都没变 → 文件没被碰过 ----
    if let Some(e) = &existing {
        if e.file_mtime == mtime && e.file_size == size {
            return Ok(());
        }
    }

    let content = atomic::read_text(abs)?;
    let hash = atomic::content_hash(&content);
    let parsed = parser::parse(&content);
    let meta_map = parsed.meta.clone().unwrap_or_default();

    // ---- 确定这个节点最终用哪个 uid ----
    let file_uid = parser::get_str(&meta_map, "id").filter(|s| !s.is_empty());
    let uid = match (&existing, &file_uid) {
        // 已有记录且文件里的 id 与库里一致 → 什么都不用做
        (Some(e), Some(f)) if e.uid == *f => e.uid.clone(),
        // 已有记录但文件里的 id 变了：如果那个 id 没被别人占用就跟随文件，
        // 否则（多半是复制粘贴造成的重复）保留库里的 uid 并把文件改回去
        (Some(e), Some(f)) => {
            let taken = node_repo::get_by_uid(db, f)?.is_some();
            if taken {
                e.uid.clone()
            } else {
                f.clone()
            }
        }
        // 已有记录但文件里没有 id → 沿用库里的 uid（后面写回文件）
        (Some(e), None) => e.uid.clone(),
        // 新节点：优先用文件里的 id
        (None, Some(f)) => {
            let taken = node_repo::get_by_uid(db, f)?.is_some();
            if taken {
                uuid::Uuid::now_v7().to_string()
            } else {
                f.clone()
            }
        }
        // 新节点且文件里没有 id → 生成一个
        (None, None) => uuid::Uuid::now_v7().to_string(),
    };

    // ---- 需要把 id 写回文件吗 ----
    let need_write_back = opts.write_back_ids
        && file_uid.as_deref() != Some(uid.as_str())
        // YAML 坏掉时不要动 front-matter，否则会破坏用户内容
        && parsed.fm_valid;

    let (final_content, final_hash, final_mtime, final_size) = if need_write_back {
        let mut map = parsed.meta.clone().unwrap_or_default();
        parser::set_str(&mut map, "id", &uid);
        let new_content = parser::serialize(&map, &parsed.body)?;
        atomic::write_atomic(abs, &new_content)?;
        let stat = std::fs::metadata(abs)?;
        let new_hash = atomic::content_hash(&new_content);
        let new_mtime = stat
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(mtime);
        let new_size = stat.len() as i64;
        (new_content, new_hash, new_mtime, new_size)
    } else {
        (content.clone(), hash.clone(), mtime, size)
    };

    // 用写回后的内容重新解析一次，保证标题/标签与磁盘一致
    let final_parsed = parser::parse(&final_content);
    let final_meta = final_parsed.meta.clone().unwrap_or_default();
    let final_title = parser::get_str(&final_meta, "title")
        .filter(|s| !s.is_empty())
        .or_else(|| parser::derive_title_from_body(&final_parsed.body))
        .unwrap_or_else(|| slug_of(rel));
    let final_tags = parser::get_tags(&final_meta);
    // 书签（starred）也是"用户语义"：**以文件为准**。
    // 索引数据库是可丢弃的派生数据，数据库一重建，这里就能把书签还原回来。
    let starred = parser::get_bool(&final_meta, "starred").unwrap_or(false);
    let body_len = final_parsed.body.chars().count() as i64;
    let fm_json = final_parsed.meta.as_ref().map(fm_to_json);

    let now = parser::now_ms();

    match existing {
        Some(e) => {
            // uid 变了（跟随文件里的 id）→ 先改主键，并把子节点的 parent_uid 一起改掉
            if e.uid != uid {
                node_repo::set_uid(db, &e.uid, &uid)?;
            }
            node_repo::update_content(
                db,
                &uid,
                &final_title,
                &final_parsed.body,
                &final_tags,
                &final_hash,
                body_len,
                final_mtime,
                final_size,
                fm_json.as_deref(),
                now,
            )?;
            // 文件里的 starred 优先（用户可能刚在外部编辑器里改了）
            node_repo::set_starred(db, &uid, starred)?;
            report.updated += 1;
        }
        None => {
            let parent_uid = parent_uid_of(db, rel)?;
            // 同上：排序号要在 parent_uid 被移动走之前算好
            let sort_order = node_repo::next_sort_order(db, parent_uid.as_deref())?;
            let node_id = node_repo::insert_node(
                db,
                &NewNode {
                    uid: uid.clone(),
                    parent_uid,
                    kind: NodeKind::Note,
                    title: final_title.clone(),
                    slug: slug_of(rel),
                    rel_path: rel.to_string(),
                    sort_order,
                    created_at: now,
                    updated_at: now,
                    content_hash: Some(final_hash.clone()),
                    body_len,
                    file_mtime: final_mtime,
                    file_size: final_size,
                    fm_json: fm_json.clone(),
                },
            )?;
            node_repo::set_tags(db, &uid, &final_tags)?;
            // 新节点也要带上书签状态
            node_repo::set_starred(db, &uid, starred)?;
            // 写入全文索引（中文展开由 repo 层统一处理）
            node_repo::replace_fts_doc(
                db,
                node_id,
                &final_title,
                &final_parsed.body,
                &final_tags,
            )?;
            report.added += 1;
        }
    }
    Ok(())
}

/// 从相对路径取文件名主干（不含扩展名）。
fn slug_of(rel: &str) -> String {
    let file = rel.rsplit('/').next().unwrap_or(rel);
    file.strip_suffix(".md")
        .or_else(|| file.strip_suffix(".MD"))
        .unwrap_or(file)
        .to_string()
}

/// 读取文件夹侧车文件里的 ID 和书签状态。
///
/// 侧车文件放在 `<文件夹>/.notehub/meta.json`，内容形如：
/// ```json
/// { "id": "0193f2c1-...", "starred": false }
/// ```
///
/// 【为什么文件夹需要侧车文件】
/// 笔记可以把 ID 写进 front-matter，但文件夹只是个空目录，没有地方存东西。
/// 而 ID 必须稳定（改名/移动后路径会变，ID 不能跟着变），
/// 所以用一个"藏在文件夹里的小文件"把 ID 带在身上。
///
/// 【为什么书签也放这里】
/// 书签是**用户语义**，按设计文档的不变量 INV-1，它必须落盘。
/// 索引数据库是可丢弃的派生数据——万一数据库损坏重建，书签不能跟着没。
pub fn read_sidecar(folder: &Path) -> Option<(String, bool)> {
    let path = folder.join(META_DIR).join("meta.json");
    let raw = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let uid = value.get("id").and_then(|v| v.as_str())?.to_string();
    let starred = value
        .get("starred")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Some((uid, starred))
}

/// 写文件夹侧车文件。
pub fn write_sidecar(folder: &Path, uid: &str, starred: bool) -> AppResult<()> {
    let path = folder.join(META_DIR).join("meta.json");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let payload = serde_json::json!({ "id": uid, "starred": starred });
    atomic::write_atomic(&path, &serde_json::to_string_pretty(&payload)?)?;
    Ok(())
}

/// 把一个节点行转换成前端用的 DTO。
pub fn to_dto(db: &Connection, node: &NodeRow) -> AppResult<crate::models::dto::NodeDto> {
    use crate::models::dto::NodeDto;
    Ok(NodeDto {
        uid: node.uid.clone(),
        parent_uid: node.parent_uid.clone(),
        kind: node.kind as u8,
        title: node.title.clone(),
        slug: node.slug.clone(),
        rel_path: node.rel_path.clone(),
        tags: node_repo::get_tags(db, &node.uid)?,
        is_starred: node.is_starred != 0,
        trashed_at: node.trashed_at,
        created_at: node.created_at,
        updated_at: node.updated_at,
        child_count: node_repo::count_children(db, &node.uid)?,
        body_len: node.body_len as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::pool;
    use std::path::Path;

    /// 测试夹具。
    ///
    /// 【为什么要两个临时目录】索引数据库**不能**放在笔记库里面，
    /// 否则扫描器会把索引目录本身也当成笔记库的子目录扫进去。
    /// 这也正是真实运行时把索引放在系统应用数据目录的原因。
    ///
    /// 返回值里两个 TempDir 都要用 `_` 前缀绑定住：临时目录被 drop 时
    /// 会连同里面的文件一起删掉，索引库被删了测试就没意义了。
    fn setup() -> (tempfile::TempDir, tempfile::TempDir, Vault, Connection) {
        let vault_dir = tempfile::tempdir().unwrap();
            // `app_dir` 现在模拟的是**旧版本**放索引的位置（%APPDATA%\com.notehub.desktop\）。
    // 索引已经搬进笔记库了，但升级时需要从这里把旧索引搬过去，
    // 所以这个临时目录留下来当"旧位置"的替身。
        let app_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();
        let db = pool::open(&vault, None).unwrap();
        (vault_dir, app_dir, vault, db)
    }

    #[test]
    fn 扫描能发现新建的笔记() {
        let (_vd, _ad, vault, db) = setup();
        std::fs::create_dir_all(vault.root().join("工作")).unwrap();
        std::fs::write(vault.root().join("工作/周报.md"), "# 周报\n\n内容").unwrap();

        let report = scan(&vault, &db, &ScanOptions::default()).unwrap();
        assert_eq!(report.added, 2, "一个文件夹 + 一个笔记");
        assert_eq!(report.scanned, 2);

        let node = node_repo::get_by_rel_path(&db, "工作/周报.md")
            .unwrap()
            .expect("笔记应该已入索引");
        assert_eq!(node.title, "周报", "标题应从正文一级标题推导");
        assert!(node.content_hash.is_some());
    }

    #[test]
    fn 扫描会回写uuid到front_matter() {
        let (_vd, _ad, vault, db) = setup();
        let f = vault.root().join("a.md");
        std::fs::write(&f, "# 标题\n\n正文").unwrap();

        scan(&vault, &db, &ScanOptions::default()).unwrap();
        let content = std::fs::read_to_string(&f).unwrap();
        assert!(content.contains("id:"), "应回写 id：{content}");
        // 再扫一次不应该重复写
        let report = scan(&vault, &db, &ScanOptions::default()).unwrap();
        assert_eq!(report.added, 0);
    }

    #[test]
    fn 关闭回写时不修改用户文件() {
        let (_vd, _ad, vault, db) = setup();
        let f = vault.root().join("b.md");
        std::fs::write(&f, "# 标题\n\n正文").unwrap();

        let opts = ScanOptions {
            write_back_ids: false,
        };
        scan(&vault, &db, &opts).unwrap();
        let content = std::fs::read_to_string(&f).unwrap();
        assert!(!content.contains("id:"), "关闭回写时不能改用户文件");
    }

    #[test]
    fn 文件被外部删除后索引会清理() {
        let (_vd, _ad, vault, db) = setup();
        let f = vault.root().join("c.md");
        std::fs::write(&f, "# 标题").unwrap();
        scan(&vault, &db, &ScanOptions::default()).unwrap();
        assert!(node_repo::get_by_rel_path(&db, "c.md").unwrap().is_some());

        std::fs::remove_file(&f).unwrap();
        let report = scan(&vault, &db, &ScanOptions::default()).unwrap();
        assert_eq!(report.removed, 1);
        assert!(node_repo::get_by_rel_path(&db, "c.md").unwrap().is_none());
    }

    #[test]
    fn 内容变化会被重新索引() {
        let (_vd, _ad, vault, db) = setup();
        let f = vault.root().join("d.md");
        std::fs::write(&f, "# 标题\n\n第一版").unwrap();
        scan(&vault, &db, &ScanOptions::default()).unwrap();
        let first_hash = node_repo::get_by_rel_path(&db, "d.md").unwrap().unwrap().content_hash;

        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(&f, "# 标题\n\n第二版内容更长").unwrap();
        scan(&vault, &db, &ScanOptions::default()).unwrap();
        let second = node_repo::get_by_rel_path(&db, "d.md").unwrap().unwrap();
        assert_ne!(first_hash, second.content_hash, "内容变了哈希必须变");
    }

    #[test]
    fn 重建索引后结果一致() {
        let (_vd, _ad, vault, db) = setup();
        std::fs::create_dir_all(vault.root().join("子/孙")).unwrap();
        std::fs::write(vault.root().join("子/孙/e.md"), "---\nid: fixed-id\n---\n# E").unwrap();
        scan(&vault, &db, &ScanOptions::default()).unwrap();

        let before = node_repo::list_all(&db).unwrap();
        // 清空索引后重建
        conn_exec(&db, "DELETE FROM nodes");
        scan(&vault, &db, &ScanOptions::default()).unwrap();
        let after = node_repo::list_all(&db).unwrap();

        assert_eq!(before.len(), after.len());
        // front-matter 里写死的 id 在重建后必须保持不变
        let e = after.iter().find(|n| n.rel_path == "子/孙/e.md").unwrap();
        assert_eq!(e.uid, "fixed-id");
    }

    fn conn_exec(db: &Connection, sql: &str) {
        db.execute_batch(sql).unwrap();
    }

    #[test]
    fn 忽略隐藏目录() {
        let (_vd, _ad, vault, db) = setup();
        std::fs::create_dir_all(vault.root().join(".git")).unwrap();
        std::fs::write(vault.root().join(".git/x.md"), "# 不该被索引").unwrap();
        scan(&vault, &db, &ScanOptions::default()).unwrap();
        assert!(node_repo::get_by_rel_path(&db, ".git/x.md").unwrap().is_none());
        let _ = Path::new("");
    }
}
