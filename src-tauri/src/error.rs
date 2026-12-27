//! 统一错误模型。
//!
//! 【在架构中的位置】最底层的公共类型。所有层（services / commands）出错时都把错误
//! 转换成 `AppError`，再由 Tauri 序列化成 JSON 抛给前端。
//!
//! 【初学者先看这里】Rust 里的错误处理有两种风格：`Result<T, E>`（可预期的失败）
//! 和 `panic!`（不该发生的崩溃）。本项目**只允许用 Result**：用户可能选错目录、
//! 文件可能被占用，这些都必须变成友好提示，而不是让应用崩掉。
//!
//! 【序列化约定】`#[serde(tag = "kind", content = "detail")]` 表示把枚举序列化成
//! `{ "kind": "notFound", "detail": "节点不存在：xxx" }` 这样的对象。
//! 前端拿到 kind 就能区分错误类型（比如 notFound 走"刷新列表"，io 走"重试"），
//! detail 则是可以直接显示给人看的中文描述。

use serde::Serialize;

/// 应用统一错误类型。
///
/// 每个变体携带一个字符串 `detail`，是给用户看的中文说明。
/// 序列化后形如 `{"kind":"io","detail":"..."}`。
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum AppError {
    /// 节点（笔记/文件夹）不存在，通常是前端拿着过期的 uid 操作。
    #[error("节点不存在：{0}")]
    NotFound(String),

    /// 同一目录下出现了同名节点。
    #[error("同名节点已存在：{0}")]
    Duplicate(String),

    /// 把节点移动到了它自己的子节点下面，会形成环。
    #[error("不能把节点移动到它自己的子节点下")]
    CycleDetected(String),

    /// 路径非法：包含 `..`、是绝对路径，或者超出了笔记库根目录。
    #[error("路径非法：{0}")]
    InvalidPath(String),

    /// 文件读写失败。
    #[error("文件操作失败：{0}")]
    Io(String),

    /// 内容解析失败（YAML 格式错误等）。
    #[error("内容解析失败：{0}")]
    Parse(String),

    /// 数据库操作失败。
    #[error("数据库错误：{0}")]
    Db(String),

    /// 还没有打开任何笔记库。
    #[error("尚未打开笔记库")]
    VaultNotOpen(String),

    /// 其它兜底错误。
    #[error("{0}")]
    Unknown(String),
}

impl AppError {
    /// 快速构造一个"其它错误"。
    pub fn unknown(msg: impl Into<String>) -> Self {
        AppError::Unknown(msg.into())
    }
}

/// 把标准库 IO 错误转成带路径信息的应用错误。
///
/// 为什么要带路径：用户看到"文件操作失败：磁盘已满"不知道是哪个文件，
/// 带上路径他才知道去哪儿找。
impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(e.to_string())
    }
}

/// 把 SQLite 错误转成应用错误。
impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError::Db(e.to_string())
    }
}

/// 把 YAML 序列化/反序列化错误转成应用错误。
impl From<serde_norway::Error> for AppError {
    fn from(e: serde_norway::Error) -> Self {
        AppError::Parse(e.to_string())
    }
}

/// 把 JSON 序列化/反序列化错误转成应用错误。
///
/// 侧车文件（文件夹的 ID 存的地方）就是 JSON 格式，
/// 读写它时出的错也归到解析错误里。
impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Parse(e.to_string())
    }
}

/// 把 ZIP 读写错误转成应用错误（导入导出用）。
impl From<zip::result::ZipError> for AppError {
    fn from(e: zip::result::ZipError) -> Self {
        AppError::Io(format!("ZIP 操作失败：{e}"))
    }
}

/// 命令的返回类型别名。
///
/// Tauri 要求命令返回值能序列化成 JSON，`Result<T, AppError>` 正是这个形状：
/// 成功时返回 `Ok(value)`，失败时把 Err 直接抛给前端（前端 `invoke` 会 reject）。
pub type AppResult<T> = Result<T, AppError>;
