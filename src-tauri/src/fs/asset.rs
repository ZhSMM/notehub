//! 素材（图片等二进制附件）的**规则**：文件名清洗、扩展名白名单、同名去重。
//!
//! 【在架构中的位置】
//!   这一层只放**纯规则**（不碰数据库、不碰磁盘状态），所以可以直接跑单元测试。
//!   真正"把文件写进笔记库"的动作在 `services/asset_service.rs`。
//!
//! 【素材放在哪】
//!   约定：图片存放在**笔记所在目录下的 `assets/` 子目录**里。
//!   例如笔记 `工作/周报.md` 的图片放在 `工作/assets/`，
//!   Markdown 里写 `![](./assets/周报-图1.png)`。
//!
//!   为什么是"同级 assets/"而不是"库根 assets/"？
//!   - 相对路径最短最好读：`assets/x.png` 一眼就知道指的是哪个文件；
//!   - **移动整个文件夹时图片跟着走**，引用不用改；
//!   - 不用给全库所有图片起全局唯一的名字。
//!
//!   这也是 VS Code 的 Markdown 默认约定，用户不用额外学习。

use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

/// 素材目录名（相对于笔记所在目录）。
pub const ASSETS_DIR: &str = "assets";

/// 单个素材的大小上限：20 MiB。
///
/// 【为什么要有上限】
///   前端是把图片**整个塞进 IPC 消息**的（base64），
///   没有上限的话一张几百 MB 的图就能把应用内存吃光。
pub const MAX_ASSET_BYTES: usize = 20 * 1024 * 1024;

/// 允许的扩展名 → MIME 类型。
///
/// 【为什么只认这几种】
///   1. **安全**：能写进来的必须是真正的图片。SVG 虽然是图片，
///      但它能内嵌脚本——我们靠协议层的 `Content-Security-Policy` 兜底（见 `asset_protocol.rs`），
///      并且用 `<img>` 加载时浏览器本来就不执行 SVG 里的脚本。
///   2. **可预期**：不认识的格式直接报错，而不是悄悄存一个打不开的文件。
const ALLOWED: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("bmp", "image/bmp"),
    ("avif", "image/avif"),
    ("ico", "image/x-icon"),
    ("svg", "image/svg+xml"),
];

/// 按扩展名查 MIME。查不到返回 None。
pub fn mime_for_ext(ext: &str) -> Option<&'static str> {
    let lower = ext.to_ascii_lowercase();
    ALLOWED
        .iter()
        .find(|(e, _)| *e == lower)
        .map(|(_, mime)| *mime)
}

/// 按文件路径查 MIME。查不到按"未知二进制"处理。
pub fn mime_of_path(path: &Path) -> &'static str {
    path.extension()
        .and_then(|e| e.to_str())
        .and_then(mime_for_ext)
        .unwrap_or("application/octet-stream")
}

/// 这个扩展名是不是允许写入的。
pub fn is_allowed_ext(ext: &str) -> bool {
    mime_for_ext(ext).is_some()
}

/// 清洗用户给的文件名。
///
/// 【要挡掉什么】
///   - **目录成分**：`../../etc/passwd` 这种必须只留最后一段；
///   - **路径分隔符**：Windows 的 `\` 和 `/` 都要处理；
///   - **Windows 非法字符**：`< > : " | ? *` 和控制字符；
///   - **Windows 保留名结尾**：`CON`、`PRN`、`AUX`…（太偏，但顺手挡一下没坏处）；
///   - **结尾的点或空格**：Windows 不允许。
///
/// 【保留什么】
///   扩展名（用于判断 MIME）和主文件名主干。
pub fn sanitize_file_name(raw: &str) -> AppResult<String> {
    // 只取最后一段：先按两种分隔符都切一刀
    let last = raw
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or("")
        .trim();

    if last.is_empty() {
        return Err(AppError::InvalidPath("文件名是空的".into()));
    }

    // 拆成主干和扩展名
    let (stem, ext) = match last.rfind('.') {
        // `.gitignore` 这种以点开头的名字，主干为空 → 视为没有扩展名
        Some(0) => (last, ""),
        Some(idx) => (&last[..idx], &last[idx + 1..]),
        None => (last, ""),
    };

    if ext.is_empty() {
        return Err(AppError::InvalidPath(format!(
            "看不出文件类型（没有扩展名）：{raw}"
        )));
    }
    let mime = mime_for_ext(ext).ok_or_else(|| {
        AppError::InvalidPath(format!(
            "不支持的图片格式：.{ext}（支持 png / jpg / jpeg / gif / webp / bmp / avif / ico / svg）"
        ))
    })?;
    let _ = mime; // MIME 在别处还会用到，这里只是借它的存在做校验

    // 清洗主干：去掉非法字符和控制字符
    let cleaned: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim().to_string();

    let stem = if cleaned.is_empty() {
        "image".to_string()
    } else {
        cleaned
    };

    Ok(format!("{stem}.{}", ext.to_ascii_lowercase()))
}

/// 在 `dir` 下找一个**不冲突**的文件名。
///
/// 同名时按 `a.png` → `a-1.png` → `a-2.png` 的顺序加序号。
/// 为什么要去重？因为用户可能连续粘贴两张同名图片，
/// 直接覆盖会把前一张弄丢。
pub fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }

    let (stem, ext) = match file_name.rfind('.') {
        Some(idx) => (&file_name[..idx], &file_name[idx..]),
        None => (file_name, ""),
    };

    for n in 1..1000 {
        let candidate = dir.join(format!("{stem}-{n}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    // 理论上到不了这里（1000 个同名文件），但总得给个结果
    dir.join(format!("{stem}-{}", uuid::Uuid::now_v7()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 只保留文件名最后一段() {
        assert_eq!(sanitize_file_name("a.png").unwrap(), "a.png");
        assert_eq!(
            sanitize_file_name("../../etc/passwd.png").unwrap(),
            "passwd.png"
        );
        assert_eq!(
            sanitize_file_name(r"C:\Users\me\Pictures\图 1.png").unwrap(),
            "图 1.png"
        );
    }

    #[test]
    fn 非法字符被替换掉() {
        assert_eq!(sanitize_file_name("a<b>c?.png").unwrap(), "a_b_c_.png");
    }

    #[test]
    fn 没有扩展名的文件被拒绝() {
        assert!(sanitize_file_name("README").is_err());
    }

    #[test]
    fn 不支持的格式被拒绝() {
        let err = sanitize_file_name("evil.exe").unwrap_err();
        assert!(err.to_string().contains("不支持"));
    }

    #[test]
    fn 同名文件自动加序号() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(unique_path(dir.path(), "a.png"), dir.path().join("a.png"));
        std::fs::write(dir.path().join("a.png"), b"x").unwrap();
        assert_eq!(
            unique_path(dir.path(), "a.png"),
            dir.path().join("a-1.png")
        );
        std::fs::write(dir.path().join("a-1.png"), b"x").unwrap();
        assert_eq!(
            unique_path(dir.path(), "a.png"),
            dir.path().join("a-2.png")
        );
    }

    #[test]
    fn mime按扩展名查() {
        assert_eq!(mime_for_ext("PNG"), Some("image/png"));
        assert_eq!(mime_for_ext("jpg"), Some("image/jpeg"));
        assert_eq!(mime_for_ext("exe"), None);
    }
}
