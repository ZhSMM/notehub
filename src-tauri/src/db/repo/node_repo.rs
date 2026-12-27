//! 节点仓储层：所有对 `nodes` / `tags` / `fts_doc` 表的 SQL 都集中在这里。
//!
//! 【分层铁律】仓储层只关心"这一行数据怎么存取"，**不含任何业务规则**。
//! 比如"删除文件夹要不要级联删子节点"这种判断属于 service 层，不在这里。
//!
//! 【为什么用仓储层】好处是 service 层的业务逻辑可以被单元测试直接调用，
//! 不需要启动 Tauri、不需要 WebView。

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::AppResult;
use crate::models::{NodeKind, NodeRow, map_node};

/// 新建节点时要写入的字段。
#[derive(Debug, Clone)]
pub struct NewNode {
    pub uid: String,
    pub parent_uid: Option<String>,
    pub kind: NodeKind,
    pub title: String,
    pub slug: String,
    pub rel_path: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub content_hash: Option<String>,
    pub body_len: i64,
    pub file_mtime: i64,
    pub file_size: i64,
    pub fm_json: Option<String>,
}

/// 插入一个节点，返回它的内部自增 id。
pub fn insert_node(conn: &Connection, n: &NewNode) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO nodes
            (uid, parent_uid, kind, title, slug, rel_path, sort_order,
             created_at, updated_at, content_hash, body_len, file_mtime, file_size, fm_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            n.uid,
            n.parent_uid,
            n.kind.as_i8(),
            n.title,
            n.slug,
            n.rel_path,
            n.sort_order,
            n.created_at,
            n.updated_at,
            n.content_hash,
            n.body_len,
            n.file_mtime,
            n.file_size,
            n.fm_json,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// 列出全部节点，**包含**回收站里的。
///
/// 扫描器用它做"对账"：磁盘上找不到的节点要从索引里清掉，
/// 但回收站里的节点物理上在 `.notehub/trash` 下，扫描器看不到，必须跳过。
pub fn list_all_including_trashed(conn: &Connection) -> AppResult<Vec<NodeRow>> {
    let mut stmt = conn.prepare("SELECT * FROM nodes")?;
    let rows = stmt.query_map([], |r| map_node(r))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 按 uid 查节点。
pub fn get_by_uid(conn: &Connection, uid: &str) -> AppResult<Option<NodeRow>> {
    Ok(conn
        .query_row("SELECT * FROM nodes WHERE uid = ?1", [uid], |r| map_node(r))
        .optional()?)
}

/// 按相对路径查节点。
pub fn get_by_rel_path(conn: &Connection, rel: &str) -> AppResult<Option<NodeRow>> {
    Ok(conn
        .query_row("SELECT * FROM nodes WHERE rel_path = ?1", [rel], |r| map_node(r))
        .optional()?)
}

/// 列出某个父节点下的直接子节点（不含回收站里的）。
///
/// 这里用了 `parent_uid IS ?1` 的写法：SQLite 的 `IS` 运算符在比较 NULL 时
/// 也能正确工作（`=` 比较 NULL 只会得到 NULL，永远不为真），
/// 这样传 `None` 就能一次覆盖"查根节点"的情况，不用写两段 SQL。
pub fn list_children(conn: &Connection, parent_uid: Option<&str>) -> AppResult<Vec<NodeRow>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM nodes
         WHERE parent_uid IS ?1 AND trashed_at IS NULL
         ORDER BY sort_order, title",
    )?;
    let rows = stmt.query_map(params![parent_uid], |r| map_node(r))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 列出全部节点（不含回收站里的）。
pub fn list_all(conn: &Connection) -> AppResult<Vec<NodeRow>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM nodes WHERE trashed_at IS NULL ORDER BY sort_order, title",
    )?;
    let rows = stmt.query_map([], |r| map_node(r))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 统计直接子节点数量（前端用它决定显示不显示展开箭头）。
pub fn count_children(conn: &Connection, uid: &str) -> AppResult<u32> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM nodes WHERE parent_uid = ?1 AND trashed_at IS NULL",
        [uid],
        |r| r.get(0),
    )?;
    Ok(n as u32)
}

/// 同级下一个可用的排序号。
pub fn next_sort_order(conn: &Connection, parent_uid: Option<&str>) -> AppResult<i64> {
    let max: Option<i64> = conn
        .query_row(
            "SELECT MAX(sort_order) FROM nodes WHERE parent_uid IS ?1 AND trashed_at IS NULL",
            params![parent_uid],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    Ok(max.unwrap_or(-1) + 1)
}

/// 删除节点（外键 CASCADE 会带走它的子节点和标签关联）。
pub fn delete_by_uid(conn: &Connection, uid: &str) -> AppResult<()> {
    conn.execute("DELETE FROM nodes WHERE uid = ?1", [uid])?;
    Ok(())
}

/// 修改节点 uid（用于跟随 front-matter 里被用户改过的 id）。
///
/// 必须同时改子节点的 parent_uid，否则树会断掉。
pub fn set_uid(conn: &Connection, old_uid: &str, new_uid: &str) -> AppResult<()> {
    conn.execute("UPDATE nodes SET uid = ?2 WHERE uid = ?1", params![old_uid, new_uid])?;
    conn.execute(
        "UPDATE nodes SET parent_uid = ?2 WHERE parent_uid = ?1",
        params![old_uid, new_uid],
    )?;
    Ok(())
}

/// 修改节点的相对路径。
pub fn set_rel_path(conn: &Connection, uid: &str, rel_path: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET rel_path = ?2 WHERE uid = ?1",
        params![uid, rel_path],
    )?;
    Ok(())
}

/// 修改节点的父节点。
pub fn set_parent(conn: &Connection, uid: &str, parent_uid: Option<&str>) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET parent_uid = ?2 WHERE uid = ?1",
        params![uid, parent_uid],
    )?;
    Ok(())
}

/// 修改排序号。
pub fn set_sort_order(conn: &Connection, uid: &str, order: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET sort_order = ?2 WHERE uid = ?1",
        params![uid, order],
    )?;
    Ok(())
}

/// 标记进 / 出回收站。
pub fn set_trashed(
    conn: &Connection,
    uid: &str,
    trashed_at: Option<i64>,
    orig_rel_path: Option<&str>,
    new_rel_path: Option<&str>,
) -> AppResult<()> {
    if let Some(new_rel) = new_rel_path {
        conn.execute(
            "UPDATE nodes SET trashed_at = ?2, orig_rel_path = ?3, rel_path = ?4 WHERE uid = ?1",
            params![uid, trashed_at, orig_rel_path, new_rel],
        )?;
    } else {
        conn.execute(
            "UPDATE nodes SET trashed_at = ?2, orig_rel_path = ?3 WHERE uid = ?1",
            params![uid, trashed_at, orig_rel_path],
        )?;
    }
    Ok(())
}

/// 设置书签。
pub fn set_starred(conn: &Connection, uid: &str, starred: bool) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET is_starred = ?2 WHERE uid = ?1",
        params![uid, if starred { 1i64 } else { 0i64 }],
    )?;
    Ok(())
}

/// 更新笔记的内容相关字段。
pub fn update_content(
    conn: &Connection,
    uid: &str,
    title: &str,
    body: &str,
    tags: &[String],
    content_hash: &str,
    body_len: i64,
    file_mtime: i64,
    file_size: i64,
    fm_json: Option<&str>,
    updated_at: i64,
) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET title = ?2, content_hash = ?3, body_len = ?4,
                file_mtime = ?5, file_size = ?6, fm_json = ?7, updated_at = ?8
         WHERE uid = ?1",
        params![
            uid,
            title,
            content_hash,
            body_len,
            file_mtime,
            file_size,
            fm_json,
            updated_at
        ],
    )?;
    set_tags(conn, uid, tags)?;
    // 同步全文索引（FTS5 外部内容表：先删后插，触发器会负责维护倒排索引）
    let node_id: i64 = conn.query_row("SELECT id FROM nodes WHERE uid = ?1", [uid], |r| r.get(0))?;
    replace_fts_doc(conn, node_id, title, body, tags)?;
    Ok(())
}

/// 修改节点标题。
pub fn set_title(conn: &Connection, uid: &str, title: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE nodes SET title = ?2 WHERE uid = ?1",
        params![uid, title],
    )?;
    Ok(())
}

/// 从全文索引里移除某个节点。
pub fn delete_fts_doc(conn: &Connection, node_id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM fts_doc WHERE id = ?1", [node_id])?;
    Ok(())
}

/// 重建某个节点的全文索引条目。
///
/// 【为什么在这里做中文展开】FTS5 的 unicode61 分词器不认中文，
/// 必须把正文预先拆成"单字 + 相邻双字"再入库，查询侧用同样的规则展开，
/// 两侧才能对上。详见 `crate::text` 模块的说明。
pub fn replace_fts_doc(
    conn: &Connection,
    node_id: i64,
    title: &str,
    body: &str,
    tags: &[String],
) -> AppResult<()> {
    let title = crate::text::expand_cjk(title);
    let body = crate::text::expand_cjk(body);
    let tags_text = crate::text::expand_cjk(&tags.join(" "));

    // 显式 DELETE + INSERT 而不是 UPDATE：
    // UPDATE 在 fts_doc 里没有对应行时不会触发任何东西，全文索引就会缺一条。
    conn.execute("DELETE FROM fts_doc WHERE id = ?1", [node_id])?;
    conn.execute(
        "INSERT INTO fts_doc (id, title, body, tags) VALUES (?1, ?2, ?3, ?4)",
        params![node_id, title, body, tags_text],
    )?;
    Ok(())
}

/// 设置某个节点的标签（先清空再写入）。
pub fn set_tags(conn: &Connection, uid: &str, tags: &[String]) -> AppResult<()> {
    conn.execute("DELETE FROM node_tags WHERE node_uid = ?1", [uid])?;
    for tag in tags {
        let tag = tag.trim();
        if tag.is_empty() {
            continue;
        }
        conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", [tag])?;
        let tag_id: i64 =
            conn.query_row("SELECT id FROM tags WHERE name = ?1", [tag], |r| r.get(0))?;
        conn.execute(
            "INSERT OR IGNORE INTO node_tags (node_uid, tag_id) VALUES (?1, ?2)",
            params![uid, tag_id],
        )?;
    }
    Ok(())
}

/// 取出某个节点的标签。
pub fn get_tags(conn: &Connection, uid: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT t.name FROM tags t JOIN node_tags nt ON nt.tag_id = t.id
         WHERE nt.node_uid = ?1 ORDER BY t.name",
    )?;
    let rows = stmt.query_map([uid], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 列出所有标签及其使用次数。
pub fn list_tags(conn: &Connection) -> AppResult<Vec<(String, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT t.name, COUNT(nt.node_uid) AS n
         FROM tags t LEFT JOIN node_tags nt ON nt.tag_id = t.id
         GROUP BY t.id, t.name ORDER BY t.name",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// 找出某个节点的所有后代（不含它自己）。
///
/// 在 Rust 里做 BFS 而不是写递归 SQL：SQLite 的递归 CTE 写起来啰嗦，
/// 而树的深度本来就浅（通常 < 10 层），BFS 完全够用。
pub fn descendants(conn: &Connection, uid: &str) -> AppResult<Vec<NodeRow>> {
    let mut result = Vec::new();
    // 用队列做 BFS：每轮取出一个节点，把它的孩子加进队列
    let mut queue: std::collections::VecDeque<String> = std::collections::VecDeque::new();
    queue.push_back(uid.to_string());
    while let Some(current) = queue.pop_front() {
        let mut stmt = conn.prepare(
            "SELECT * FROM nodes WHERE parent_uid = ?1 AND trashed_at IS NULL",
        )?;
        let children: Vec<NodeRow> = stmt
            .query_map(params![current], |r| map_node(r))?
            .collect::<Result<Vec<_>, _>>()?;
        for c in children {
            queue.push_back(c.uid.clone());
            result.push(c);
        }
    }
    Ok(result)
}

/// 找出某个节点的所有后代（不含它自己），**包含**回收站里的。
///
/// 还原回收站里的文件夹时必须用这个版本：
/// 被删除的子树里每个节点的 `trashed_at` 都已被设置，
/// 用 `descendants`（过滤了回收站）会返回空列表，导致子节点还原不了。
pub fn descendants_including_trashed(
    conn: &Connection,
    uid: &str,
) -> AppResult<Vec<NodeRow>> {
    let mut result = Vec::new();
    let mut queue: std::collections::VecDeque<String> = std::collections::VecDeque::new();
    queue.push_back(uid.to_string());
    while let Some(current) = queue.pop_front() {
        let mut stmt = conn.prepare("SELECT * FROM nodes WHERE parent_uid = ?1")?;
        let children: Vec<NodeRow> = stmt
            .query_map(params![current], |r| map_node(r))?
            .collect::<Result<Vec<_>, _>>()?;
        for c in children {
            queue.push_back(c.uid.clone());
            result.push(c);
        }
    }
    Ok(result)
}

/// 沿 parent 链向上回溯，判断 `ancestor_uid` 是否是 `uid` 的祖先。
///
/// 【严格语义】节点**不算自己的祖先**（所以 `is_ancestor(x, x)` 返回 false）。
/// 防环校验要覆盖"移到自己下面"这种情况时，
/// 由调用方单独判断 `uid == target`，不要指望这个函数。
///
/// 这是**防环校验**的核心：把文件夹 A 拖进它自己的子文件夹 B 里，
/// 会让 parent 链变成一个环，遍历时就会无限循环。
pub fn is_ancestor(conn: &Connection, ancestor_uid: &str, uid: &str) -> AppResult<bool> {
    // 从 uid 的**父节点**开始回溯（自身不算祖先）
    let mut current = get_by_uid(conn, uid)?.and_then(|n| n.parent_uid);
    let mut guard = 0;
    while let Some(cur) = current {
        guard += 1;
        if guard > 1000 {
            // 理论上到不了这里；真到了说明库里已经有环了，直接判定为 true 拦住操作
            return Ok(true);
        }
        if cur == ancestor_uid {
            return Ok(true);
        }
        current = get_by_uid(conn, &cur)?.and_then(|n| n.parent_uid);
    }
    Ok(false)
}

/// 统计笔记数量与节点总数。
pub fn count_nodes(conn: &Connection) -> AppResult<(u32, u32)> {
    let total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM nodes WHERE trashed_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let notes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM nodes WHERE kind = 1 AND trashed_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    Ok((total as u32, notes as u32))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::vault::Vault;

    /// 建一棵 A > B > C 的树。
    fn fixture() -> (tempfile::TempDir, tempfile::TempDir, Connection, Vault) {
        let vault_dir = tempfile::tempdir().unwrap();
            // `app_dir` 现在模拟的是**旧版本**放索引的位置（%APPDATA%\com.notehub.desktop\）。
    // 索引已经搬进笔记库了，但升级时需要从这里把旧索引搬过去，
    // 所以这个临时目录留下来当"旧位置"的替身。
        let app_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();
        let db = crate::db::pool::open(&vault, None).unwrap();

        let mut parent: Option<String> = None;
        for (name, kind) in [("A", NodeKind::Folder), ("B", NodeKind::Folder), ("C", NodeKind::Note)] {
            let uid = uuid::Uuid::now_v7().to_string();
            let now = crate::fs::parser::now_ms();
            insert_node(
                &db,
                &NewNode {
                    uid: uid.clone(),
                    parent_uid: parent.clone(),
                    kind,
                    title: name.to_string(),
                    slug: name.to_string(),
                    rel_path: name.to_string(),
                    sort_order: 0,
                    created_at: now,
                    updated_at: now,
                    content_hash: None,
                    body_len: 0,
                    file_mtime: 0,
                    file_size: 0,
                    fm_json: None,
                },
            )
            .unwrap();
            parent = Some(uid);
        }
        (vault_dir, app_dir, db, vault)
    }

    #[test]
    fn 祖先判断方向不能搞反() {
        let (_vd, _ad, db, _v) = fixture();
        let a = get_by_uid(&db, "A").unwrap_or(None);
        let _ = a;

        // 直接按 rel_path 取 uid
        let uid_a = get_by_rel_path(&db, "A").unwrap().unwrap().uid;
        let uid_b = get_by_rel_path(&db, "B").unwrap().unwrap().uid;
        let uid_c = get_by_rel_path(&db, "C").unwrap().unwrap().uid;

        // is_ancestor(x, y) = "x 是不是 y 的祖先"
        assert!(is_ancestor(&db, &uid_a, &uid_b).unwrap(), "A 是 B 的祖先");
        assert!(is_ancestor(&db, &uid_b, &uid_c).unwrap(), "B 是 C 的祖先");
        assert!(is_ancestor(&db, &uid_a, &uid_c).unwrap(), "A 是 C 的祖先");
        // 反过来必须是 false —— 防环校验就依赖这个方向
        assert!(!is_ancestor(&db, &uid_b, &uid_a).unwrap(), "B 不是 A 的祖先");
        assert!(!is_ancestor(&db, &uid_c, &uid_a).unwrap(), "C 不是 A 的祖先");
        assert!(!is_ancestor(&db, &uid_a, &uid_a).unwrap(), "自己不是自己的祖先");
    }

    #[test]
    fn 统计节点与笔记数() {
        let (_vd, _ad, db, _v) = fixture();
        let (total, notes) = count_nodes(&db).unwrap();
        assert_eq!(total, 3);
        assert_eq!(notes, 1);
    }
}
