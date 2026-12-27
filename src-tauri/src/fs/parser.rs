//! front-matter（Markdown 文件头部的 YAML 元数据块）的解析与序列化。
//!
//! 【初学者先看这里】front-matter 长这样：
//! ```text
//! ---
//! id: 0193f2c1-...
//! title: 我的笔记
//! tags: [rust, tauri]
//! ---
//!
//! # 正文从这里开始
//! ```
//! 上面 `---` 到 `---` 之间的部分是 YAML 元数据，下面是 Markdown 正文。
//!
//! 【本文件的核心原则：绝不破坏用户数据】
//! 1. 用户自己写的**未知字段**（比如 `custom_field: 任意值`）必须原样保留；
//! 2. YAML 语法错误时**不能**把文件内容改坏，要保留原文；
//! 3. 字段顺序要稳定，否则每次保存 Git diff 都是一片噪音。
//!
//! 这三点靠 `serde_norway::Mapping` 实现 —— 它的底层是有序映射（IndexMap），
//! 插入已有字段时不会改变位置，新增字段追加到末尾。

use serde_norway::{Mapping, Value};

use crate::error::{AppError, AppResult};

/// 解析一篇笔记的结果。
#[derive(Debug, Clone, Default)]
pub struct ParsedNote {
    /// 解析成功的 front-matter 映射；没有或解析失败时为 None。
    pub meta: Option<Mapping>,
    /// 原始 front-matter 文本（不含 `---` 分隔符），解析失败时也尽量保留。
    pub raw_fm: Option<String>,
    /// 正文部分。
    pub body: String,
    /// front-matter 是否是格式正确的 YAML。
    ///
    /// 为什么单独记一个标志：YAML 写错了（比如多了一个空格）时，
    /// 我们不能默默丢掉那段内容，得让调用方知道"这个文件的元数据没读懂"。
    pub fm_valid: bool,
}

/// 应用托管的字段。
///
/// 这些字段由应用维护，用户可以看但不建议手改（手改也会被应用接管）。
#[derive(Debug, Clone)]
pub struct ManagedMeta {
    pub uid: String,
    pub title: String,
    pub tags: Vec<String>,
    pub created_at: i64,
}

/// 把文本切成 `(front-matter YAML 片段, 正文)`。
///
/// 规则：
/// - 第一行必须正好是 `---`（允许带 BOM 和 CRLF 换行）；
/// - 之后第一个正好是 `---` 或 `...` 的行作为结束；
/// - **没有闭合的 front-matter 视为不存在**（返回 None + 全文作为正文），
///   这样即使用户把 `---` 写坏了，文件也不会打不开。
pub fn split_front_matter(text: &str) -> (Option<&str>, &str) {
    // 有些编辑器会在文件开头写 BOM（字节顺序标记），先去掉
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);

    let first_line_end = match text.find('\n') {
        Some(i) => i + 1,
        // 整个文件只有一行，且不是 "---" → 没有 front-matter
        None => return (None, text),
    };
    let first_line = text[..first_line_end].trim_end_matches(['\r', '\n']);
    if first_line.trim_end() != "---" {
        return (None, text);
    }

    let rest = &text[first_line_end..];
    let mut yaml_len = 0usize;
    let mut body_start: Option<usize> = None;
    for line in rest.split_inclusive('\n') {
        let t = line.trim_end_matches(['\r', '\n']).trim_end();
        if t == "---" || t == "..." {
            body_start = Some(first_line_end + yaml_len + line.len());
            break;
        }
        yaml_len += line.len();
    }

    match body_start {
        // 找到了结束标记：前面是 YAML，后面是正文
        Some(b) => (Some(&text[first_line_end..first_line_end + yaml_len]), &text[b..]),
        // 没找到结束标记 → 当作没有 front-matter，整篇都是正文
        None => (None, text),
    }
}

/// 解析一篇笔记。
///
/// YAML 解析失败时不会返回错误，而是把**整篇原文**当作正文、
/// `fm_valid` 标记为 false —— 这样用户的坏 YAML 仍然原样保留在文件里，
/// 应用不会"好心"地把它删掉。
pub fn parse(text: &str) -> ParsedNote {
    let (yaml, body) = split_front_matter(text);
    match yaml {
        Some(y) => match serde_norway::from_str::<Mapping>(y) {
            Ok(m) => ParsedNote {
                meta: Some(m),
                raw_fm: Some(y.to_string()),
                body: body.to_string(),
                fm_valid: true,
            },
            Err(e) => {
                tracing::warn!("front-matter YAML 解析失败，按纯正文处理：{e}");
                ParsedNote {
                    meta: None,
                    raw_fm: Some(y.to_string()),
                    body: text.to_string(),
                    fm_valid: false,
                }
            }
        },
        None => ParsedNote {
            meta: None,
            raw_fm: None,
            body: text.to_string(),
            fm_valid: true,
        },
    }
}

/// 读取字符串字段。
pub fn get_str(map: &Mapping, name: &str) -> Option<String> {
    map.get(&Value::String(name.to_string()))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// 读取标签数组。
///
/// 兼容两种写法：`tags: [a, b]` 和多行的
/// ```yaml
/// tags:
///   - a
///   - b
/// ```
/// 另外也兼容 `tags: "a, b"` 这种手滑写法。
pub fn get_tags(map: &Mapping) -> Vec<String> {
    match map.get(&Value::String("tags".to_string())) {
        Some(Value::Sequence(seq)) => seq
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect(),
        Some(Value::String(s)) => s
            .split(',')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

/// 写入字符串字段。
///
/// 关键点：如果字段已存在，`insert` 会**保留原来的位置**，
/// 只有新字段才会追加到末尾 —— 这样用户的字段顺序不会被应用打乱。
pub fn set_str(map: &mut Mapping, name: &str, value: &str) {
    map.insert(
        Value::String(name.to_string()),
        Value::String(value.to_string()),
    );
}

/// 写入标签数组。
pub fn set_tags(map: &mut Mapping, tags: &[String]) {
    let seq = Value::Sequence(
        tags.iter()
            .map(|t| Value::String(t.clone()))
            .collect(),
    );
    map.insert(Value::String("tags".to_string()), seq);
}

/// 读取布尔字段。
///
/// 【为什么要兼容多种写法】
/// YAML 里 `starred: true` 是布尔类型；但用户可能手动改过，写成 `starred: "true"`
/// 或者 `starred: 'yes'`。两种都要能读回来，
/// 否则用户的书签会在"重建索引"后莫名其妙消失（因为索引是从文件重建的）。
pub fn get_bool(map: &Mapping, name: &str) -> Option<bool> {
    match map.get(&Value::String(name.to_string())) {
        Some(Value::Bool(b)) => Some(*b),
        Some(Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "true" | "yes" | "1" | "on" => Some(true),
            "false" | "no" | "0" | "off" => Some(false),
            _ => None,
        },
        Some(Value::Number(n)) => Some(n.as_i64().unwrap_or(0) != 0),
        _ => None,
    }
}

/// 写入布尔字段。
///
/// 写成真正的 YAML 布尔（`starred: true`）而不是字符串（`starred: 'true'`），
/// 这样用户用别的编辑器打开时也能一眼看懂是什么意思。
pub fn set_bool(map: &mut Mapping, name: &str, value: bool) {
    map.insert(Value::String(name.to_string()), Value::Bool(value));
}

/// 从正文里推导标题：取第一个 `# 一级标题`。
///
/// 没有一级标题就返回 None，由调用方退化为使用文件名。
pub fn derive_title_from_body(body: &str) -> Option<String> {
    for line in body.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# ") {
            let title = rest.trim();
            if !title.is_empty() {
                return Some(title.to_string());
            }
        }
        // 跳过 front-matter 之后的空行，遇到别的内容就说明没有标题了
        if !t.is_empty() && !t.starts_with('#') {
            return None;
        }
    }
    None
}

/// 把元数据映射和正文合成为完整的文件文本。
pub fn serialize(meta: &Mapping, body: &str) -> AppResult<String> {
    let yaml = serde_norway::to_string(&Value::Mapping(meta.clone()))?;
    // 统一保证正文以换行开头，避免 `---` 和正文黏在一起
    let body = if body.starts_with('\n') {
        body.to_string()
    } else {
        format!("\n{body}")
    };
    Ok(format!("---\n{yaml}---\n{body}"))
}

/// 把用户编辑后的内容与应用托管字段合并，产出最终要写盘的文本。
///
/// 合并策略：
/// - 以**用户传入的** front-matter 为基础（用户可能改了标题、标签）；
/// - 应用托管字段（id / title / tags / created / updated）由应用覆盖；
/// - 用户传入内容里没有 front-matter 时，用托管字段新建一个；
/// - 用户传入内容里的未知字段，因为是"以它为基础"，天然被保留。
pub fn merge_and_serialize(
    incoming: &ParsedNote,
    managed: &ManagedMeta,
    updated_at: i64,
) -> AppResult<String> {
    // 前端传来的内容 YAML 解析失败 → 整篇原文当正文，原始坏块保留在正文里，不丢数据
    let mut map = incoming.meta.clone().unwrap_or_default();

    set_str(&mut map, "id", &managed.uid);
    set_str(&mut map, "title", &managed.title);
    set_tags(&mut map, &managed.tags);
    set_str(&mut map, "created", &format_timestamp(managed.created_at));
    set_str(&mut map, "updated", &format_timestamp(updated_at));

    serialize(&map, &incoming.body)
}

/// 把 Unix 毫秒时间戳格式化成 ISO8601 字符串。
///
/// 用人类可读的格式是为了让 Git diff 好看：一眼能看出"这篇笔记上次改是什么时候"。
pub fn format_timestamp(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| ms.to_string())
}

/// 当前时间戳（Unix 毫秒）。
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// 清洗文件名：移除 Windows 不允许的字符。
///
/// Windows 禁止的字符是 `\ / : * ? " < > |`。
/// 另外结尾的点也要去掉（Windows 不允许文件名以点结尾）。
pub fn sanitize_filename(name: &str) -> String {
    let mut out: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if (c as u32) < 0x20 => '-',
            c => c,
        })
        .collect();
    out = out.trim().trim_matches('.').trim().to_string();
    if out.is_empty() {
        out = "未命名".to_string();
    }
    // Windows 保留设备名
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    let stem = out.split('.').next().unwrap_or("").to_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        out = format!("_{out}");
    }
    out
}

/// 生成不与同目录已有文件重名的 slug。
///
/// 同名时追加 ` (2)`、` (3)`…… 注意是**追加而不是覆盖**，
/// 覆盖会直接吃掉用户的数据，是绝对不能做的。
pub fn unique_slug(base: &str, existing: &[String]) -> String {
    let base = sanitize_filename(base);
    if !existing.iter().any(|e| e == &base) {
        return base;
    }
    for i in 2..10_000 {
        let candidate = format!("{base} ({i})");
        if !existing.iter().any(|e| e == &candidate) {
            return candidate;
        }
    }
    format!("{base} ({})", uuid::Uuid::now_v7())
}

/// 错误转换辅助：把错误包成 AppError。
pub fn parse_err(msg: impl Into<String>) -> AppError {
    AppError::Parse(msg.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 切分正常front_matter() {
        let text = "---\nid: abc\ntitle: 标题\n---\n\n# 正文\n";
        let (yaml, body) = split_front_matter(text);
        assert!(yaml.unwrap().contains("id: abc"));
        assert!(body.contains("# 正文"));
    }

    #[test]
    fn 没有front_matter时整篇是正文() {
        let text = "# 直接就是正文\n";
        let (yaml, body) = split_front_matter(text);
        assert!(yaml.is_none());
        assert_eq!(body, text);
    }

    #[test]
    fn 未闭合的front_matter不丢内容() {
        let text = "---\nid: abc\n没有结束标记\n";
        let (yaml, body) = split_front_matter(text);
        assert!(yaml.is_none());
        assert_eq!(body, text, "内容必须原样保留");
    }

    #[test]
    fn 解析失败时原文保留() {
        let text = "---\nid: abc\n  坏缩进: [\n---\n正文";
        let parsed = parse(text);
        assert!(!parsed.fm_valid);
        assert_eq!(parsed.body, text, "坏 YAML 时必须保留全文");
    }

    #[test]
    fn 未知字段与顺序被保留() {
        let incoming = parse("---\ntitle: 用户标题\ncustom: 我的字段\nid: old\n---\n正文");
        let managed = ManagedMeta {
            uid: "new-uid".into(),
            title: "应用标题".into(),
            tags: vec!["a".into()],
            created_at: 1_700_000_000_000,
        };
        let out = merge_and_serialize(&incoming, &managed, 1_700_000_001_000).unwrap();
        assert!(out.contains("custom: 我的字段"), "用户字段不能丢");
        assert!(out.contains("id: new-uid"), "id 由应用接管");
        assert!(out.contains("正文"));

        // 顺序：title 仍在第一位，custom 紧随其后
        let title_pos = out.find("title:").unwrap();
        let custom_pos = out.find("custom:").unwrap();
        assert!(title_pos < custom_pos, "已有字段的位置不能被改变");
    }

    #[test]
    fn 标签两种写法都能读() {
        let inline = parse("---\ntags: [rust, tauri]\n---\n");
        assert_eq!(get_tags(inline.meta.as_ref().unwrap()), vec!["rust", "tauri"]);

        let block = parse("---\ntags:\n  - rust\n  - tauri\n---\n");
        assert_eq!(get_tags(block.meta.as_ref().unwrap()), vec!["rust", "tauri"]);
    }

    #[test]
    fn 从正文推导标题() {
        assert_eq!(derive_title_from_body("# 我的标题\n正文"), Some("我的标题".into()));
        assert_eq!(derive_title_from_body("没有标题"), None);
    }

    #[test]
    fn 清洗非法文件名() {
        assert_eq!(sanitize_filename("a/b:c*d?e"), "a-b-c-d-e");
        assert_eq!(sanitize_filename("   "), "未命名");
        assert_eq!(sanitize_filename("CON"), "_CON");
    }

    #[test]
    fn 同名时追加序号而不是覆盖() {
        let existing = vec!["笔记".to_string()];
        assert_eq!(unique_slug("笔记", &existing), "笔记 (2)");
        assert_eq!(unique_slug("别的", &existing), "别的");
    }
}
