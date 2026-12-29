//! 前后端传输用的数据结构（DTO = Data Transfer Object）。
//!
//! 【为什么要有这一层】Rust 内部的 `NodeRow` 带 `id`、`fm_json`、`sort_order` 这些
//! 内部字段，直接暴露给前端会带来两个问题：
//! 1. 前端可能误用 `id`（自增整数）而不是 `uid`（UUID）去寻址，一旦数据库重建就失效；
//! 2. 内部字段变动（加一列、改含义）会变成前端的破坏性变更。
//!
//! 所以这里定义一套"只包含前端真正需要的字段"的窄接口，并且用
//! `#[serde(rename_all = "camelCase")]` 把 Rust 的 snake_case 转成前端习惯的 camelCase。

use serde::{Deserialize, Serialize};

/// 节点类型：0=文件夹，1=笔记。
pub const KIND_FOLDER: u8 = 0;
/// 节点类型：0=文件夹，1=笔记。
pub const KIND_NOTE: u8 = 1;

/// 目录树节点。树面板、搜索结果、回收站列表都用它。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeDto {
    /// 稳定唯一标识（UUID v7）。前端所有操作都传这个。
    pub uid: String,
    /// 父节点 uid，根层级为 None。
    pub parent_uid: Option<String>,
    /// 0=文件夹 1=笔记。
    pub kind: u8,
    /// 显示标题。
    pub title: String,
    /// 文件名主干。
    pub slug: String,
    /// 相对库根的路径，例如 "工作/周报.md"。
    pub rel_path: String,
    /// 标签列表。
    pub tags: Vec<String>,
    /// 是否已加书签。
    pub is_starred: bool,
    /// 在回收站中的时间戳，None 表示不在回收站。
    pub trashed_at: Option<i64>,
    /// 创建时间（Unix 毫秒）。
    pub created_at: i64,
    /// 最后修改时间（Unix 毫秒）。
    pub updated_at: i64,
    /// 直接子节点数量（前端用它决定要不要显示展开箭头）。
    pub child_count: u32,
    /// 正文字数。
    pub body_len: u32,
}

/// 笔记正文。`content` 是**完整文件原文（含 front-matter）**。
///
/// 为什么要给原文而不是只给正文？
/// 因为 front-matter 里可能有用户自己写的字段，应用不能弄丢它。
/// 前端编辑时保存整篇原文，后端解析后再决定如何合并，
/// 这样"应用托管字段"和"用户私有字段"都能保住。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteContentDto {
    pub uid: String,
    /// 完整文件原文。
    pub content: String,
    pub title: String,
    pub tags: Vec<String>,
    pub updated_at: i64,
    /// 笔记相对**库根**的路径，例如 "工作/周报.md"。
    ///
    /// 【为什么前端需要它】
    ///   Markdown 里的图片写的是**相对路径**（`assets/x.png`），
    ///   前端要把它翻译成"库里的哪个文件"，就必须知道这篇笔记在哪一层。
    ///   有了 rel_path 就能算出相对路径的基准目录，不必把绝对路径暴露给前端。
    pub rel_path: String,
}

/// 一张存进笔记库的素材（图片）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDto {
    /// 落盘后的文件名（已清洗、已去重），例如 "图 1.png"。
    pub file_name: String,
    /// 相对**这篇笔记所在目录**的路径，例如 "assets/图 1.png"。
    /// 前端拿它直接拼 `![](...)` 就行。
    pub rel_path: String,
    /// 相对**库根**的路径，例如 "工作/assets/图 1.png"。
    pub vault_rel_path: String,
    /// 字节数。
    pub size: u64,
    /// MIME 类型，例如 "image/png"。
    pub mime: String,
}

/// 笔记库信息。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    /// 库根目录的绝对路径。
    pub path: String,
    /// 库名（目录名）。
    pub name: String,
    /// 节点总数（含文件夹）。
    pub node_count: u32,
    /// 笔记数。
    pub note_count: u32,
    /// 上次索引完成的时间（Unix 毫秒）。
    pub indexed_at: i64,
}

/// 应用设置。
///
/// 和内部的 `settings::AppSettings` 字段一样，但用 camelCase 序列化给前端。
/// 之所以多这一层：内部的设置结构可能带上"前端不需要也不该知道的字段"
/// （比如文件路径），DTO 是给前端的**窄接口**。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDto {
    /// 是否把 UUID 回写进用户文件。
    pub write_back_ids: bool,
    /// 回收站保留天数（0 = 永不自动清理）。
    pub trash_retention_days: u32,
}

/// 重建索引的结果报告。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReindexReport {
    /// 扫描到的文件数。
    pub scanned: u32,
    /// 新增进索引的节点数。
    pub added: u32,
    /// 内容有变化的节点数。
    pub updated: u32,
    /// 从索引里移除的节点数（文件被外部删掉了）。
    pub removed: u32,
    /// 耗时（毫秒）。
    pub duration_ms: u64,
}

/// 全文搜索命中项。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHitDto {
    /// 命中的笔记 uid。
    pub uid: String,
    /// 笔记标题。
    pub title: String,
    /// 笔记的相对路径。
    pub rel_path: String,
    /// 带 `<mark>` 标记的命中片段（HTML 片段，插入页面时要注意转义）。
    pub snippet: String,
    /// 相关度分数，越小越相关。
    pub score: f64,
}

/// 标签及其使用次数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagDto {
    pub name: String,
    /// 有多少篇笔记用了这个标签。
    pub count: i64,
}

/// 双链解析结果。
///
/// 前端渲染 `[[标题]]` 时用它判断这个链接是否指向一个真实存在的笔记。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WikilinkTarget {
    /// 目标笔记的 uid；不存在时为 None。
    pub uid: Option<String>,
    /// 链接里写的标题。
    pub title: String,
    /// 目标是否存在。
    pub exists: bool,
    /// 是否有多个同名候选（有歧义，链接会指向最近更新的那个）。
    pub ambiguous: bool,
}

/// 导出格式。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportFormat {
    /// 单个笔记导出为 .md 文件。
    Md,
    /// 子树/整库导出为 ZIP。
    Zip,
}

/// 导入结果报告。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    /// 成功导入的条目数。
    pub imported: u32,
    /// 因为 id 冲突而被重新分配 id 的条目数。
    pub renamed: u32,
    /// 跳过的条目（不支持的格式等）。
    pub skipped: u32,
    /// 错误信息列表。
    pub errors: Vec<String>,
}

/// 回收站条目。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItemDto {
    pub uid: String,
    pub title: String,
    pub kind: u8,
    /// 删除前的路径，还原时用。
    pub orig_rel_path: String,
    /// 删除时间（Unix 毫秒）。
    pub trashed_at: i64,
}
