//! 笔记相关的业务服务：新建、读取、保存、重命名、删除到回收站、还原。
//!
//! 【初学者先看这里】这一层回答的问题是："用户点了『新建笔记』之后，
//! 到底要改哪些东西？"
//! 答案是三件事，**必须一起做完**：
//! 1. 改文件系统（建文件 / 改文件 / 移动文件）；
//! 2. 改索引数据库（nodes 表 + 全文索引）；
//! 3. 通知前端（广播事件，由 command 层做）。
//!
//! 只做第 1 步会怎样？索引里没有这个节点 → 树里看不到它。
//! 只做第 2 步会怎样？数据库里有节点但磁盘上没有文件 → 打开是空白，保存就报错。
//! 所以这三步的**顺序**也很重要：**先改文件，成功了再改索引**。
//! 万一文件操作失败，索引保持原样，状态依然一致。

use rusqlite::Connection;

use crate::db::repo::node_repo::{self, NewNode};
use crate::error::{AppError, AppResult};
use crate::fs::atomic;
use crate::fs::parser;
use crate::fs::scanner;
use crate::fs::vault::{META_DIR, Vault};
use crate::models::dto::{NodeDto, NoteContentDto, TrashItemDto};
use crate::models::{NodeKind, NodeRow, fm_to_json};
use crate::text::expand_cjk;

/// 把父目录相对路径和文件名拼起来。
fn join_rel(parent_rel: &str, name: &str) -> String {
    if parent_rel.is_empty() {
        name.to_string()
    } else {
        format!("{parent_rel}/{name}")
    }
}

/// 解析"要往哪里放"：返回 (父目录相对路径, 父节点 uid)。
///
/// 传 None 表示放到库根。
/// 如果传进来的是一篇**笔记**（而不是文件夹），自动用它的父文件夹——
/// 否则用户永远没法在笔记里面建东西，这符合直觉。
fn resolve_parent(
    db: &Connection,
    parent_uid: Option<&str>,
) -> AppResult<(String, Option<String>)> {
    let Some(uid) = parent_uid else {
        return Ok((String::new(), None));
    };
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("父节点不存在：{uid}")))?;
    let parent = if node.kind == NodeKind::Note.as_i8() {
        node.parent_uid.clone()
    } else {
        Some(node.uid.clone())
    };
    let rel = match &parent {
        Some(p) => node_repo::get_by_uid(db, p)?.map(|n| n.rel_path).unwrap_or_default(),
        None => String::new(),
    };
    Ok((rel, parent))
}

/// 新建一篇笔记。
pub fn create_note(
    vault: &Vault,
    db: &Connection,
    parent_uid: Option<&str>,
    title: &str,
) -> AppResult<NodeDto> {
    let (parent_rel, parent) = resolve_parent(db, parent_uid)?;

    // 同级重名检查：同名时自动加 " (2)"，绝不覆盖用户的文件
    let siblings = node_repo::list_children(db, parent.as_deref())?;
    let existing_slugs: Vec<String> = siblings.iter().map(|n| n.slug.clone()).collect();
    let slug = parser::unique_slug(title, &existing_slugs);

    let rel_path = join_rel(&parent_rel, &format!("{slug}.md"));
    let uid = uuid::Uuid::now_v7().to_string();
    let now = parser::now_ms();
    let display_title = if title.trim().is_empty() {
        slug.clone()
    } else {
        title.trim().to_string()
    };

    // 初始内容 = front-matter + 空正文
    let mut map = serde_norway::Mapping::new();
    parser::set_str(&mut map, "id", &uid);
    parser::set_str(&mut map, "title", &display_title);
    parser::set_tags(&mut map, &[]);
    parser::set_str(&mut map, "created", &parser::format_timestamp(now));
    parser::set_str(&mut map, "updated", &parser::format_timestamp(now));
    let content = parser::serialize(&map, "")?;

    // 先落盘
    let abs = vault.resolve(&rel_path)?;
    atomic::write_atomic(&abs, &content)?;
    // 记录文件的修改时间与大小：扫描器靠这两个值做"快速路径"判断，
    // 如果这里不记录，扫描器会以为文件变了，多做一次无谓的重新索引。
    let stat = std::fs::metadata(&abs)?;
    let file_mtime = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(now);
    let file_size = stat.len() as i64;

    // 再入库
    let node_id = node_repo::insert_node(
        db,
        &NewNode {
            uid: uid.clone(),
            parent_uid: parent.clone(),
            kind: NodeKind::Note,
            title: display_title.clone(),
            slug: slug.clone(),
            rel_path: rel_path.clone(),
            sort_order: node_repo::next_sort_order(db, parent.as_deref())?,
            created_at: now,
            updated_at: now,
            content_hash: Some(atomic::content_hash(&content)),
            body_len: 0,
            file_mtime,
            file_size,
            fm_json: Some(fm_to_json(&map)),
        },
    )?;
    node_repo::replace_fts_doc(db, node_id, &expand_cjk(&display_title), "", &[])?;

    let node = node_repo::get_by_uid(db, &uid)?
        .ok_or_else(|| AppError::NotFound(uid.clone()))?;
    scanner::to_dto(db, &node)
}

/// 新建一个文件夹。
pub fn create_folder(
    vault: &Vault,
    db: &Connection,
    parent_uid: Option<&str>,
    title: &str,
) -> AppResult<NodeDto> {
    let (parent_rel, parent) = resolve_parent(db, parent_uid)?;
    let siblings = node_repo::list_children(db, parent.as_deref())?;
    let existing_slugs: Vec<String> = siblings.iter().map(|n| n.slug.clone()).collect();
    let slug = parser::unique_slug(title, &existing_slugs);
    let rel_path = join_rel(&parent_rel, &slug);

    let uid = uuid::Uuid::now_v7().to_string();
    let now = parser::now_ms();
    let display_title = if title.trim().is_empty() {
        slug.clone()
    } else {
        title.trim().to_string()
    };

    // 建目录 + 写侧车（文件夹的 ID 存在里面，目录被移动时 ID 跟着走）
    let abs = vault.resolve(&rel_path)?;
    std::fs::create_dir_all(&abs)?;
    scanner::write_sidecar(&abs, &uid, false)?;

    node_repo::insert_node(
        db,
        &NewNode {
            uid: uid.clone(),
            parent_uid: parent.clone(),
            kind: NodeKind::Folder,
            title: display_title.clone(),
            slug: slug.clone(),
            rel_path: rel_path.clone(),
            sort_order: node_repo::next_sort_order(db, parent.as_deref())?,
            created_at: now,
            updated_at: now,
            content_hash: None,
            body_len: 0,
            file_mtime: 0,
            file_size: 0,
            fm_json: None,
        },
    )?;

    let node = node_repo::get_by_uid(db, &uid)?
        .ok_or_else(|| AppError::NotFound(uid.clone()))?;
    scanner::to_dto(db, &node)
}

/// 读取一篇笔记的完整内容。
pub fn read_note(vault: &Vault, db: &Connection, uid: &str) -> AppResult<NoteContentDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("笔记不存在：{uid}")))?;
    if node.kind != NodeKind::Note.as_i8() {
        return Err(AppError::InvalidPath("该节点不是笔记".into()));
    }
    let abs = vault.resolve(&node.rel_path)?;
    let content = atomic::read_text(&abs)?;
    Ok(NoteContentDto {
        uid: uid.to_string(),
        content,
        title: node.title.clone(),
        tags: node_repo::get_tags(db, uid)?,
        updated_at: node.updated_at,
        rel_path: node.rel_path.clone(),
    })
}

/// 保存一篇笔记。
///
/// 【前端传进来的是什么】
///   `body` 是**正文**（不含 front-matter）。
///   标题和标签通过 `title_override` / `tags_override` 单独传（可以不传 = 不改）。
///
/// 【为什么不让前端传整篇原文】
///   因为 front-matter 现在**不在编辑器里显示**（用户看不到也改不到），
///   让前端再拼一遍会带来两个麻烦：
///   1. 正文的开头如果正好是 `---`（Markdown 分隔线很常见），
///      拼出来的文件会被后端解析成"front-matter 从这里开始"，
///      **正文被吃掉当成了元数据**；
///   2. 前端得自己做 YAML 序列化，规则很难和后端保持一致。
///
///   所以职责划清楚：**后端负责 front-matter，前端只管正文**。
///   front-matter 从**磁盘上的原文件**里取——用户的自定义字段、字段顺序、
///   手写注释，全都是原样保留的。
pub fn save_note(
    vault: &Vault,
    db: &Connection,
    uid: &str,
    body: &str,
    title_override: Option<&str>,
    tags_override: Option<&[String]>,
) -> AppResult<NodeDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("笔记不存在：{uid}")))?;
    if node.kind != NodeKind::Note.as_i8() {
        return Err(AppError::InvalidPath("该节点不是笔记".into()));
    }

    // --- 先读磁盘上的原文件，拿到 front-matter ---
    let abs = vault.resolve(&node.rel_path)?;
    let old_text = std::fs::read_to_string(&abs)?;
    let (yaml_text, _old_body) = parser::split_front_matter(&old_text);

    // front-matter 有三种情况，分别处理：
    //   a) 有且 YAML 合法 → 正常合并（用户字段保留，托管字段覆盖）
    //   b) 有但 YAML 坏了 → **原文照抄**，只换正文，绝不重建元数据
    //   c) 原本就没有 → 新建一个（应用要往里写 id，这是 INV-1 的要求）
    let mut raw_fm: Option<String> = None;
    let mut meta_map = match yaml_text {
        Some(y) => match serde_norway::from_str::<serde_norway::Mapping>(y) {
            Ok(m) => m,
            Err(e) => {
                tracing::warn!("front-matter YAML 解析失败，保留原文不重建：{e}");
                raw_fm = Some(y.to_string());
                serde_norway::Mapping::new()
            }
        },
        None => serde_norway::Mapping::new(),
    };

    // 标题：属性行传过来的优先，其次 front-matter 里的，再次正文的一级标题，最后退回文件名
    let title = title_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| parser::get_str(&meta_map, "title").filter(|s| !s.is_empty()))
        .or_else(|| parser::derive_title_from_body(body))
        .unwrap_or_else(|| node.slug.clone());

    // 标签：同上
    let tags = match tags_override {
        Some(t) => t.to_vec(),
        None => parser::get_tags(&meta_map),
    };

    let managed = parser::ManagedMeta {
        uid: uid.to_string(),
        title: title.clone(),
        tags: tags.clone(),
        created_at: node.created_at,
    };
    let now = parser::now_ms();

    let new_content = match raw_fm {
        // 情况 b：YAML 坏了，原文照抄，只换正文
        Some(raw) => parser::serialize_raw(&raw, body),
        // 情况 a / c：正常合并
        None => {
            parser::set_str(&mut meta_map, "id", &managed.uid);
            parser::set_str(&mut meta_map, "title", &managed.title);
            parser::set_tags(&mut meta_map, &managed.tags);
            parser::set_str(&mut meta_map, "created", &parser::format_timestamp(managed.created_at));
            parser::set_str(&mut meta_map, "updated", &parser::format_timestamp(now));
            parser::serialize(&meta_map, body)?
        }
    };

    // --- 第一步：改文件 ---
    atomic::write_atomic(&abs, &new_content)?;

    // --- 第二步：改索引 ---
    let stat = std::fs::metadata(&abs)?;
    let mtime = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(now);
    let reparsed = parser::parse(&new_content);
    let body = reparsed.body.clone();
    let body_len = body.chars().count() as i64;
    let fm_json = reparsed.meta.as_ref().map(fm_to_json);

    node_repo::update_content(
        db,
        uid,
        &title,
        &body,
        &tags,
        &atomic::content_hash(&new_content),
        body_len,
        mtime,
        stat.len() as i64,
        fm_json.as_deref(),
        now,
    )?;

    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(uid.to_string()))?;
    scanner::to_dto(db, &node)
}

/// 重命名节点（笔记或文件夹）。
pub fn rename_node(
    vault: &Vault,
    db: &Connection,
    uid: &str,
    new_title: &str,
) -> AppResult<NodeDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;

    let clean = parser::sanitize_filename(new_title);
    let is_note = node.kind == NodeKind::Note.as_i8();
    // 文件夹不加扩展名，笔记要加 .md
    let new_file_name = if is_note {
        format!("{clean}.md")
    } else {
        clean.clone()
    };

    // 父目录相对路径
    let parent_rel = node
        .parent_uid
        .as_ref()
        .and_then(|p| node_repo::get_by_uid(db, p).ok().flatten())
        .map(|n| n.rel_path)
        .unwrap_or_default();
    let new_rel = join_rel(&parent_rel, &new_file_name);

    // 同名冲突检查
    if new_rel != node.rel_path {
        if let Some(existing) = node_repo::get_by_rel_path(db, &new_rel)? {
            if existing.uid != uid {
                return Err(AppError::Duplicate(format!(
                    "目标位置已存在同名节点：{new_file_name}"
                )));
            }
        }
    }

    // --- 第一步：改文件系统 ---
    let old_abs = vault.resolve(&node.rel_path)?;
    let new_abs = vault.resolve(&new_rel)?;
    if old_abs != new_abs {
        std::fs::rename(&old_abs, &new_abs)?;
    }

    // --- 第二步：改索引（含所有后代） ---
    node_repo::set_rel_path(db, uid, &new_rel)?;
    node_repo::set_title(db, uid, &clean)?;
    // 后代节点的路径前缀也要跟着改
    for d in node_repo::descendants(db, uid)? {
        let suffix = &d.rel_path[node.rel_path.len()..];
        node_repo::set_rel_path(db, &d.uid, &format!("{new_rel}{suffix}"))?;
    }

    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(uid.to_string()))?;
    scanner::to_dto(db, &node)
}

/// 移动节点（拖拽换位置 / 调整同级排序）。
///
/// 【参数语义】
/// - `new_parent_uid = Some(x)`：移到 x 下面；
/// - `new_parent_uid = None`：**移到库根**（不是"保持原父目录"）；
/// - `index = Some(i)`：插到目标父目录的第 i 个位置；`None` 表示追加到末尾。
///
/// 同级重排时，前端要显式把当前父目录的 uid 传进来（不能传 None），
/// 否则会被理解成"移到库根"。
///
/// 【最重要的安全检查：防环】
/// 把文件夹 A 拖进它自己的子文件夹 B 里，会让 parent 链变成环，
/// 遍历树时就会无限循环（应用直接卡死）。所以必须检查：
/// 目标父节点不能是自己，也不能是自己的任何祖先。
pub fn move_node(
    vault: &Vault,
    db: &Connection,
    uid: &str,
    new_parent_uid: Option<&str>,
    index: Option<i64>,
) -> AppResult<NodeDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;

    // ---- 防环检查 ----
    if let Some(target) = new_parent_uid {
        if target == uid {
            return Err(AppError::CycleDetected("不能把节点移动到自己下面".into()));
        }
        // is_ancestor(a, b) 的语义是"a 是不是 b 的祖先"（从 b 往上回溯找 a）。
        // 这里要问的是"目标位置 target 是不是 uid 的后代"，
        // 等价于"uid 是不是 target 的祖先"，所以参数顺序是 (uid, target)。
        if node_repo::is_ancestor(db, uid, target)? {
            return Err(AppError::CycleDetected(
                "不能把节点移动到它自己的子节点下".into(),
            ));
        }
    }

    // 目标父目录。None = 移到库根。
    let target_parent: Option<String> = new_parent_uid.map(|p| p.to_string());
    let parent_rel = match &target_parent {
        Some(p) => node_repo::get_by_uid(db, p)?
            .map(|n| n.rel_path)
            .ok_or_else(|| AppError::NotFound(format!("目标父节点不存在：{p}")))?,
        None => String::new(),
    };

    // 新路径 = 新父目录 + 原文件名（文件名本身不变，只是位置变了）
    let file_name = if node.kind == NodeKind::Note.as_i8() {
        format!("{}.md", node.slug)
    } else {
        node.slug.clone()
    };
    let new_rel = join_rel(&parent_rel, &file_name);

    // 同名冲突检查（排除自己和自己的后代）
    if new_rel != node.rel_path {
        if let Some(existing) = node_repo::get_by_rel_path(db, &new_rel)? {
            // 自己或自己的后代不算冲突（它们会跟着一起移动）
            let is_self_or_descendant = existing.uid == uid
                || node_repo::is_ancestor(db, uid, &existing.uid)?;
            if !is_self_or_descendant {
                return Err(AppError::Duplicate(format!(
                    "目标位置已存在同名节点：{file_name}"
                )));
            }
        }
    }

    // ---- 第一步：改文件系统 ----
    let old_abs = vault.resolve(&node.rel_path)?;
    let new_abs = vault.resolve(&new_rel)?;
    if old_abs != new_abs {
        if let Some(parent) = new_abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&old_abs, &new_abs)?;
    }

    // ---- 第二步：改索引 ----
    // 计算新的排序号：插到 index 位置，其余同级节点往后挪
    let siblings = node_repo::list_children(db, target_parent.as_deref())?;
    let mut ordered: Vec<NodeRow> = siblings
        .into_iter()
        .filter(|s| s.uid != uid)
        .collect();
    let insert_at = index
        .map(|i| i.clamp(0, ordered.len() as i64) as usize)
        .unwrap_or(ordered.len());
    ordered.insert(insert_at, node.clone());

    for (i, s) in ordered.iter().enumerate() {
        node_repo::set_sort_order(db, &s.uid, i as i64)?;
    }

    node_repo::set_parent(db, uid, target_parent.as_deref())?;
    node_repo::set_rel_path(db, uid, &new_rel)?;
    // 后代节点的路径前缀也要跟着改
    for d in node_repo::descendants(db, uid)? {
        let suffix = &d.rel_path[node.rel_path.len()..];
        node_repo::set_rel_path(db, &d.uid, &format!("{new_rel}{suffix}"))?;
    }

    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(uid.to_string()))?;
    scanner::to_dto(db, &node)
}

/// 切换书签状态，返回切换后的节点。
///
/// 书签是**用户语义**，按设计文档的不变量 INV-1，
/// 它必须落在 front-matter 里（`starred: true`），不能只存在数据库里，
/// 否则索引数据库一丢，用户的书签就永久没了。
pub fn toggle_star(vault: &Vault, db: &Connection, uid: &str) -> AppResult<NodeDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;
    let new_state = node.is_starred == 0;

    // 落盘：写进 front-matter
    if node.kind == NodeKind::Note.as_i8() {
        let abs = vault.resolve(&node.rel_path)?;
        let content = atomic::read_text(&abs)?;
        let parsed = parser::parse(&content);
        let mut map = parsed.meta.clone().unwrap_or_default();
        // 写成真正的 YAML 布尔（starred: true），用户用别的编辑器打开也看得懂
        parser::set_bool(&mut map, "starred", new_state);
        let now = parser::now_ms();
        let new_content = parser::serialize(&map, &parsed.body)?;
        atomic::write_atomic(&abs, &new_content)?;
        let stat = std::fs::metadata(&abs)?;
        node_repo::update_content(
            db,
            uid,
            &node.title,
            &parsed.body,
            &node_repo::get_tags(db, uid)?,
            &atomic::content_hash(&new_content),
            parsed.body.chars().count() as i64,
            stat.modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(now),
            stat.len() as i64,
            Some(&crate::models::fm_to_json(&map)),
            now,
        )?;
        node_repo::set_starred(db, uid, new_state)?;
    } else {
        // 文件夹没法写 front-matter，状态写在侧车文件里（和 id 放在一起）
        let abs = vault.resolve(&node.rel_path)?;
        scanner::write_sidecar(&abs, &node.uid, new_state)?;
        node_repo::set_starred(db, uid, new_state)?;
    }

    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(uid.to_string()))?;
    scanner::to_dto(db, &node)
}

/// 列出所有加了书签的节点。
pub fn list_starred(db: &Connection) -> AppResult<Vec<NodeDto>> {
    let mut stmt = db.prepare(
        "SELECT * FROM nodes WHERE is_starred = 1 AND trashed_at IS NULL ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |r| crate::models::map_node(r))?;
    let list = rows.collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::with_capacity(list.len());
    for row in list {
        out.push(scanner::to_dto(db, &row)?);
    }
    Ok(out)
}

/// 记录"最近打开"。
///
/// 这属于**设备状态**而不是笔记内容，所以存在索引库（%APPDATA%）里，
/// 不进 Vault、不进 Git。
pub fn touch_recent(db: &Connection, uid: &str) -> AppResult<()> {
    db.execute(
        "INSERT INTO recent_notes (uid, opened_at) VALUES (?1, ?2)
         ON CONFLICT(uid) DO UPDATE SET opened_at = excluded.opened_at",
        rusqlite::params![uid, parser::now_ms()],
    )?;
    Ok(())
}

/// 列出最近打开的笔记（按时间倒序）。
pub fn list_recent(db: &Connection, limit: i64) -> AppResult<Vec<NodeDto>> {
    let limit = limit.clamp(1, 100);
    let mut stmt = db.prepare(
        "SELECT n.* FROM recent_notes r
         JOIN nodes n ON n.uid = r.uid
         WHERE n.trashed_at IS NULL
         ORDER BY r.opened_at DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit], |r| crate::models::map_node(r))?;
    let list = rows.collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::with_capacity(list.len());
    for row in list {
        out.push(scanner::to_dto(db, &row)?);
    }
    Ok(out)
}

/// 把节点移到回收站。
///
/// 【为什么是"移动"不是"删除"】这样才能还原，而且即使索引数据库整个丢了，
/// 文件还在 `.notehub/trash` 里，用户自己也能在文件管理器里找回来。
pub fn delete_to_trash(vault: &Vault, db: &Connection, uid: &str) -> AppResult<()> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;
    if node.trashed_at.is_some() {
        return Ok(()); // 已经在回收站里了
    }

    let now = parser::now_ms();
    let trash_dir = vault.trash_dir();
    std::fs::create_dir_all(&trash_dir)?;

    let old_abs = vault.resolve(&node.rel_path)?;
    // 回收站里的文件名带上 uid，避免同名互相覆盖
    let trash_name = format!("{}-{}", node.uid, node.slug);
    let trash_abs = trash_dir.join(&trash_name);
    if old_abs.exists() {
        std::fs::rename(&old_abs, &trash_abs)?;
    }

    let new_rel = format!("{META_DIR}/trash/{trash_name}");
    node_repo::set_trashed(
        db,
        uid,
        Some(now),
        Some(&node.rel_path),
        Some(&new_rel),
    )?;
    // 子树里的节点也要标记
    for d in node_repo::descendants(db, uid)? {
        let suffix = &d.rel_path[node.rel_path.len()..];
        let d_new_rel = format!("{new_rel}{suffix}");
        node_repo::set_trashed(db, &d.uid, Some(now), Some(&d.rel_path), Some(&d_new_rel))?;
    }
    // 从全文索引里移除
    if let Ok(Some(row)) = node_repo::get_by_uid(db, uid) {
        node_repo::delete_fts_doc(db, row.id)?;
    }
    Ok(())
}

/// 从回收站还原。
pub fn restore_from_trash(vault: &Vault, db: &Connection, uid: &str) -> AppResult<NodeDto> {
    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;
    let Some(orig_rel) = node.orig_rel_path.clone() else {
        return Err(AppError::InvalidPath("该节点不在回收站中".into()));
    };

    // 目标位置可能被占用了（比如用户在回收站期间又建了同名文件）
    let mut target_rel = orig_rel.clone();
    if node_repo::get_by_rel_path(db, &target_rel)?.is_some() {
        let stem = orig_rel.trim_end_matches(".md");
        let base = stem.strip_suffix(".md").unwrap_or(stem);
        let sibling = base.to_string();
        let slug = parser::unique_slug(
            &sibling,
            &node_repo::list_children(db, node.parent_uid.as_deref())?
                .iter()
                .map(|n| n.slug.clone())
                .collect::<Vec<_>>(),
        );
        target_rel = if orig_rel.ends_with(".md") {
            format!("{slug}.md")
        } else {
            slug
        };
    }

    // --- 第一步：把文件移回原位 ---
    let trash_abs = vault.resolve(&node.rel_path)?;
    let target_abs = vault.resolve(&target_rel)?;
    if trash_abs.exists() {
        if let Some(parent) = target_abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&trash_abs, &target_abs)?;
    }

    // --- 第二步：改索引 ---
    node_repo::set_trashed(db, uid, None, None, Some(&target_rel))?;
    // 整棵子树一起还原。注意这里要用"包含回收站"的版本：
    // 被删掉的子节点本身也带着 trashed_at 标记。
    let base_len = node.orig_rel_path.clone().unwrap_or_default().len();
    for d in node_repo::descendants_including_trashed(db, uid)? {
        let orig = d.orig_rel_path.clone().unwrap_or_default();
        // 只取相对父节点的后缀；万一数据异常导致长度不够，就退化成空后缀
        let suffix = if orig.len() >= base_len {
            &orig[base_len..]
        } else {
            ""
        };
        let d_target = format!("{target_rel}{suffix}");
        node_repo::set_trashed(db, &d.uid, None, None, Some(&d_target))?;
    }

    // 重新入全文索引
    if node.kind == NodeKind::Note.as_i8() {
        if let Ok(content) = atomic::read_text(&target_abs) {
            let parsed = parser::parse(&content);
            let tags = node_repo::get_tags(db, uid)?;
            let node_id: i64 =
                db.query_row("SELECT id FROM nodes WHERE uid = ?1", [uid], |r| r.get(0))?;
            node_repo::replace_fts_doc(db, node_id, &node.title, &parsed.body, &tags)?;
        }
    }

    let node = node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(uid.to_string()))?;
    scanner::to_dto(db, &node)
}

/// 清空回收站：**物理删除**里面的所有内容。
///
/// 【这是整个应用里唯一会真正删除用户文件的地方】
/// 所以命令层必须要求前端做二次确认。
///
/// 返回被删除的条目数。
pub fn empty_trash(vault: &Vault, db: &Connection) -> AppResult<i64> {
    // 1. 先删数据库记录（execute 返回的是受影响的行数，类型是 usize）
    let removed = db.execute("DELETE FROM nodes WHERE trashed_at IS NOT NULL", [])? as i64;
    // 顺带清掉全文索引里的孤儿条目（fts_doc 没有外键约束，要自己维护）
    db.execute("DELETE FROM fts_doc WHERE id NOT IN (SELECT id FROM nodes)", [])?;

    // 2. 再删磁盘上的文件
    let trash_dir = vault.trash_dir();
    if trash_dir.exists() {
        for entry in std::fs::read_dir(&trash_dir)? {
            let path = entry?.path();
            if path.is_dir() {
                std::fs::remove_dir_all(&path)?;
            } else {
                std::fs::remove_file(&path)?;
            }
        }
    }
    Ok(removed)
}

/// 清理**超过保留期**的回收站条目（物理删除）。
///
/// 【和 empty_trash 的区别】
///   `empty_trash` 是"全清"，需要用户二次确认；
///   这个是"只清过期的"，是**自动**跑的（每次打开笔记库时），
///   所以只碰那些**明确超过保留期**的条目，不影响用户还能救回来的东西。
///
/// 【retention_days = 0 表示永不自动清理】
///   这时直接返回 0，什么都不做。
///
/// 【为什么先删文件再删数据库】
///   和 empty_trash 一样：**先改文件系统，成功了再改索引**。
///   万一删文件失败（比如被别的程序占用），索引里还留着这条记录，
///   用户在回收站面板里还能看到它、还能还原，不会"凭空消失"。
///
/// 返回被删除的条目数。
pub fn purge_expired_trash(vault: &Vault, db: &Connection, retention_days: u32) -> AppResult<i64> {
    // 0 = 永不自动清理
    if retention_days == 0 {
        return Ok(0);
    }

    let now = parser::now_ms();
    let one_day_ms = 24 * 60 * 60 * 1000i64;
    let cutoff = now - (retention_days as i64) * one_day_ms;

    // 1. 找出所有过期条目
    let expired: Vec<(String, String)> = {
        let mut stmt = db.prepare(
            "SELECT uid, rel_path FROM nodes
             WHERE trashed_at IS NOT NULL AND trashed_at < ?1",
        )?;
        let rows = stmt.query_map([cutoff], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    if expired.is_empty() {
        return Ok(0);
    }

    // 2. 先删磁盘上的文件
    //    注意：删掉一个文件夹时，它下面的子节点（子节点也在回收站里）会跟着一起消失。
    //    后面遍历到那些子节点时，文件已经不在了 —— 所以要先 exists() 判断再删，
    //    不能因为"文件不存在"就报错。
    for (_, rel_path) in &expired {
        let Ok(abs) = vault.resolve(rel_path) else {
            continue;
        };
        if !abs.exists() {
            continue;
        }
        if abs.is_dir() {
            std::fs::remove_dir_all(&abs)?;
        } else {
            std::fs::remove_file(&abs)?;
        }
    }

    // 3. 再删数据库记录
    //
    //    【为什么按 expired.len() 计数，而不是累加每条 DELETE 的影响行数】
    //    nodes.parent_uid 上有 ON DELETE CASCADE：
    //    删掉文件夹那一行时，它里面的笔记会被**级联**删掉，
    //    等我们再 DELETE 那一行时，它已经不存在了（影响 0 行）。
    //    累加的话会少算——用户看到"清理了 1 个"，实际清了 2 个。
    //    而"过期条目数"正好是用户能对得上的数字
    //    （回收站面板里显示的就是这些条目）。
    for (uid, _) in &expired {
        db.execute("DELETE FROM nodes WHERE uid = ?1", [uid])?;
    }
    // 顺带清掉全文索引里的孤儿条目（fts_doc 没有外键约束，要自己维护）
    db.execute("DELETE FROM fts_doc WHERE id NOT IN (SELECT id FROM nodes)", [])?;

    Ok(expired.len() as i64)
}

/// 列出回收站里的内容。
pub fn list_trash(db: &Connection) -> AppResult<Vec<TrashItemDto>> {
    let mut stmt = db.prepare(
        "SELECT * FROM nodes WHERE trashed_at IS NOT NULL ORDER BY trashed_at DESC",
    )?;
    let rows = stmt.query_map([], |r| crate::models::map_node(r))?;
    let all = rows.collect::<Result<Vec<_>, _>>()?;
    Ok(all
        .into_iter()
        .map(|n| TrashItemDto {
            uid: n.uid,
            title: n.title,
            kind: n.kind as u8,
            orig_rel_path: n.orig_rel_path.unwrap_or_default(),
            trashed_at: n.trashed_at.unwrap_or_default(),
        })
        .collect())
}
