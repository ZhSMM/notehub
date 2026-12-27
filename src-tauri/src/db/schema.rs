//! 数据库表结构。
//!
//! 【初学者先看这里】SQLite 是**单文件**数据库，一个 .db 文件就是一个库。
//! 本文件定义了整个索引库的表结构，索引库本身放在**系统应用数据目录**里
//! （不在用户的笔记库里），因为它是**派生数据**——删了可以从笔记库重建。
//!
//! 【表之间的关系】
//! ```text
//! nodes (节点：文件夹和笔记统一建模)
//!   ├── parent_uid  自引用 → 构成树（邻接表模型）
//!   ├── tags  一对多 → node_tags → tags
//!   └── fts_doc 一对一 → note_fts (FTS5 全文索引)
//! ```

/// 当前 schema 版本。将来改表结构时用来做迁移判断。
pub const SCHEMA_VERSION: i64 = 1;

/// 全部建表语句。可以在任何时候重复执行（都是 IF NOT EXISTS）。
pub const SCHEMA_SQL: &str = r#"
-- ===== 节点表：文件夹与笔记统一建模 =====
CREATE TABLE IF NOT EXISTS nodes (
    id            INTEGER PRIMARY KEY,          -- 内部自增键，仅用于 SQL 内部关联
    uid           TEXT    NOT NULL UNIQUE,      -- 对外唯一标识（UUID v7）
    parent_uid    TEXT    REFERENCES nodes(uid) ON DELETE CASCADE,
    kind          INTEGER NOT NULL,             -- 0=文件夹 1=笔记
    title         TEXT    NOT NULL DEFAULT '',
    slug          TEXT    NOT NULL DEFAULT '',
    rel_path      TEXT    NOT NULL UNIQUE,      -- 相对库根的正斜杠路径
    sort_order    INTEGER NOT NULL DEFAULT 0,   -- 同级排序
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    content_hash  TEXT,                         -- 正文 sha256，增量同步用
    body_len      INTEGER NOT NULL DEFAULT 0,
    file_mtime    INTEGER NOT NULL DEFAULT 0,   -- 文件修改时间（毫秒）
    file_size     INTEGER NOT NULL DEFAULT 0,   -- 文件字节数
    fm_json       TEXT,                         -- front-matter（JSON 形式）
    trashed_at    INTEGER,                      -- 非空 = 在回收站
    orig_rel_path TEXT,                         -- 入回收站前的路径，还原用
    is_starred    INTEGER NOT NULL DEFAULT 0,
    is_expanded   INTEGER NOT NULL DEFAULT 0,
    CHECK (kind IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_nodes_parent  ON nodes(parent_uid, sort_order);
CREATE INDEX IF NOT EXISTS idx_nodes_trashed ON nodes(trashed_at);
CREATE INDEX IF NOT EXISTS idx_nodes_kind    ON nodes(kind, trashed_at);

-- ===== 标签 =====
CREATE TABLE IF NOT EXISTS tags (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS node_tags (
    node_uid TEXT    NOT NULL REFERENCES nodes(uid) ON DELETE CASCADE,
    tag_id   INTEGER NOT NULL REFERENCES tags(id)   ON DELETE CASCADE,
    PRIMARY KEY (node_uid, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_node_tags_tag ON node_tags(tag_id);

-- ===== 全文索引 =====
-- fts_doc 是 FTS5 的"内容源"表：正文真正存在这里，FTS5 只存倒排索引。
-- 这种"外部内容表"模式的好处是重建索引时不用从 FTS5 内部表里捞数据，
-- 也避免了直接写 FTS5 内部表导致索引损坏。
CREATE TABLE IF NOT EXISTS fts_doc (
    id    INTEGER PRIMARY KEY,   -- 与 nodes.id 对应
    title TEXT NOT NULL,
    body  TEXT NOT NULL,
    tags  TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS note_fts USING fts5(
    title, body, tags,
    content='fts_doc',
    content_rowid='id',
    tokenize = "unicode61 remove_diacritics 2"
);

-- FTS5 外部内容表模式要求用触发器手动同步增删改
CREATE TRIGGER IF NOT EXISTS fts_ai AFTER INSERT ON fts_doc BEGIN
    INSERT INTO note_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;

CREATE TRIGGER IF NOT EXISTS fts_ad AFTER DELETE ON fts_doc BEGIN
    INSERT INTO note_fts(note_fts, rowid, title, body, tags)
    VALUES ('delete', old.id, old.title, old.body, old.tags);
END;

CREATE TRIGGER IF NOT EXISTS fts_au AFTER UPDATE ON fts_doc BEGIN
    INSERT INTO note_fts(note_fts, rowid, title, body, tags)
    VALUES ('delete', old.id, old.title, old.body, old.tags);
    INSERT INTO note_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;

-- ===== 应用设置（写在索引库里，方便跟着库走）=====
CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- ===== 最近打开 =====
-- 属于"应用状态"而不是"笔记内容"，所以放在索引库里（索引库本身在
-- <库根>/.notehub/index.db，随库走、但被 .gitignore 排除）。
-- 它跟着**这个库的这份索引**走，而不是跟着笔记走：
-- 每台设备各自维护自己的"最近打开"，不参与版本库的合并。
CREATE TABLE IF NOT EXISTS recent_notes (
    uid       TEXT PRIMARY KEY REFERENCES nodes(uid) ON DELETE CASCADE,
    opened_at INTEGER NOT NULL
);
"#;
