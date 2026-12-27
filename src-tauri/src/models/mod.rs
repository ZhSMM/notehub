//! 数据模型层。
//!
//! 区分两类东西：
//! - **DTO**（`dto.rs`）：前后端之间传输用的结构，字段名是 camelCase。
//! - **内部结构**（本文件）：Rust 内部用的结构，可以带 SQLite 相关细节。
//!
//! 为什么一定要分开：SQLite 表里我们用 `id`（自增整数）做内部关联，
//! 用 `uid`（UUID）做对外标识。前端只需要 uid 那一层，多暴露 id 反而容易误用。

pub mod dto;

use serde_norway::Value;

/// 节点类型。
///
/// 目录和笔记在数据库里是同一张表，用这个字段区分。
/// 这样做的好处是"树"只有一个概念，不需要两张表两套逻辑。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    /// 文件夹
    Folder = 0,
    /// 笔记（一个 .md 文件）
    Note = 1,
}

impl NodeKind {
    pub fn from_i8(v: i64) -> Option<Self> {
        match v {
            0 => Some(NodeKind::Folder),
            1 => Some(NodeKind::Note),
            _ => None,
        }
    }

    pub fn as_i8(self) -> i64 {
        self as i64
    }
}

/// 数据库中 `nodes` 表的一行。
///
/// 字段与 `db/schema.rs` 里的建表语句一一对应。
/// 这里**手写** `FromRow` 实现而不是用 `#[derive(FromRow)]`：
/// 手写版本按**列名**取值（`row.get("uid")`），即使将来往表里加列、
/// 或者调整列的物理顺序，这里的代码也不会错位。
#[derive(Debug, Clone)]
pub struct NodeRow {
    /// 内部自增主键，仅用于 SQL 内部关联，不暴露给前端。
    pub id: i64,
    /// 对外唯一标识（UUID v7），前端所有操作都用它寻址。
    pub uid: String,
    /// 父节点的 uid，根节点为 None。
    pub parent_uid: Option<String>,
    /// 0=文件夹 1=笔记
    pub kind: i64,
    pub title: String,
    /// 文件名主干（不含扩展名）。
    pub slug: String,
    /// 相对库根的路径，用正斜杠分隔，例如 "工作/周报.md"。
    pub rel_path: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
    /// 正文内容的 sha256，用于判断"文件是否真的变了"。
    pub content_hash: Option<String>,
    /// 正文字数。
    pub body_len: i64,
    /// 文件修改时间（毫秒），扫描器用它做"快速路径"判断。
    pub file_mtime: i64,
    /// 文件字节数，同上。
    pub file_size: i64,
    /// 解析后的 front-matter（JSON 形式）。
    pub fm_json: Option<String>,
    /// 进入回收站的时间，None 表示不在回收站。
    pub trashed_at: Option<i64>,
    /// 入回收站前的原路径，还原时用。
    pub orig_rel_path: Option<String>,
    pub is_starred: i64,
    pub is_expanded: i64,
}

/// 把一行查询结果映射成 `NodeRow`。
///
/// 【为什么手写而不是用 derive】
/// rusqlite 0.44 **移除了 `FromRow` trait**（行映射 API 被重构了），
/// 所以只能自己把列读出来组装。
/// 好消息是 `Row::get` 支持按**列名**取值（`row.get("uid")`），
/// 这样即使将来往表里加列或调整列顺序，这段代码也不会错位。
pub fn map_node(row: &rusqlite::Row<'_>) -> rusqlite::Result<NodeRow> {
    Ok(NodeRow {
        id: row.get("id")?,
        uid: row.get("uid")?,
        parent_uid: row.get("parent_uid")?,
        kind: row.get("kind")?,
        title: row.get("title")?,
        slug: row.get("slug")?,
        rel_path: row.get("rel_path")?,
        sort_order: row.get("sort_order")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        content_hash: row.get("content_hash")?,
        body_len: row.get("body_len")?,
        file_mtime: row.get("file_mtime")?,
        file_size: row.get("file_size")?,
        fm_json: row.get("fm_json")?,
        trashed_at: row.get("trashed_at")?,
        orig_rel_path: row.get("orig_rel_path")?,
        is_starred: row.get("is_starred")?,
        is_expanded: row.get("is_expanded")?,
    })
}

impl NodeRow {
    pub fn kind_enum(&self) -> NodeKind {
        NodeKind::from_i8(self.kind).unwrap_or(NodeKind::Note)
    }
}

/// 从 JSON 字符串里还原 front-matter 映射。
///
/// 存库时用 JSON 而不是直接存 YAML：SQLite 不懂 YAML，但懂 JSON，
/// 存进去之后可以直接用 SQL 的 json 扩展查询，也方便反序列化。
pub fn parse_fm_json(raw: &str) -> Option<serde_norway::Mapping> {
    let value: Value = serde_json::from_str(raw).ok()?;
    match value {
        Value::Mapping(m) => Some(m),
        _ => None,
    }
}

/// 把 front-matter 映射序列化成 JSON 字符串。
pub fn fm_to_json(map: &serde_norway::Mapping) -> String {
    serde_json::to_string(map).unwrap_or_else(|_| "{}".to_string())
}
