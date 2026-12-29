//! 原子写文件。
//!
//! 【初学者先看这里】"原子写"的意思是：要么文件完整地变成新内容，要么完全不变，
//! 绝不会出现"写了一半"的破损文件。原理是**先写临时文件，再改名**——
//! 改名是原子的操作（操作系统保证），而直接往目标文件写不是（写到一半断电就废了）。
//!
//! 【Windows 的坑】Linux/macOS 上 `rename` 可以直接覆盖已存在的文件，
//! 但 **Windows 上不行**——`std::fs::rename` 在目标已存在时会直接失败。
//! 所以这里的做法是：先把旧文件改名成 `.bak` 备份，再把临时文件改名成正式文件，
//! 成功后删掉备份；万一第二步失败，把备份改回原名，数据不会丢。

use std::path::Path;

use crate::error::{AppError, AppResult};

/// 原子地把 `content` 写入 `path`。
pub fn write_atomic(path: &Path, content: &str) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::InvalidPath(format!("路径没有父目录：{}", path.display())))?;
    let file_name = path
        .file_name()
        .ok_or_else(|| AppError::InvalidPath(format!("路径没有文件名：{}", path.display())))?
        .to_string_lossy()
        .to_string();

    // 临时文件和备份文件都用点开头，扫描器会忽略隐藏文件
    let tmp = dir.join(format!(".{file_name}.tmp"));
    let bak = dir.join(format!(".{file_name}.bak"));

    std::fs::write(&tmp, content)?;

    // 把旧文件挪到备份位置
    let had_old = path.exists();
    if had_old {
        let _ = std::fs::remove_file(&bak);
        std::fs::rename(path, &bak)?;
    }

    match std::fs::rename(&tmp, path) {
        Ok(()) => {
            if had_old {
                let _ = std::fs::remove_file(&bak);
            }
            Ok(())
        }
        Err(e) => {
            // 新文件没能就位 → 回滚，把旧文件恢复回去
            if had_old {
                let _ = std::fs::rename(&bak, path);
            }
            let _ = std::fs::remove_file(&tmp);
            Err(AppError::Io(format!("写入 {} 失败：{e}", path.display())))
        }
    }
}

/// 原子地把**二进制内容**写入 `path`。
///
/// 【为什么要单独一个函数】
///   `write_atomic` 收的是 `&str`，只适合文本。
///   图片是二进制，必须按字节写——用 `String` 会遇到无效 UTF-8 直接失败。
///   流程和 `write_atomic` 完全一样：先写临时文件，再改名。
pub fn write_atomic_bytes(path: &Path, content: &[u8]) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::InvalidPath(format!("路径没有父目录：{}", path.display())))?;
    let file_name = path
        .file_name()
        .ok_or_else(|| AppError::InvalidPath(format!("路径没有文件名：{}", path.display())))?
        .to_string_lossy()
        .to_string();

    let tmp = dir.join(format!(".{file_name}.tmp"));
    let bak = dir.join(format!(".{file_name}.bak"));

    std::fs::write(&tmp, content)?;

    let had_old = path.exists();
    if had_old {
        let _ = std::fs::remove_file(&bak);
        std::fs::rename(path, &bak)?;
    }

    match std::fs::rename(&tmp, path) {
        Ok(()) => {
            if had_old {
                let _ = std::fs::remove_file(&bak);
            }
            Ok(())
        }
        Err(e) => {
            if had_old {
                let _ = std::fs::rename(&bak, path);
            }
            let _ = std::fs::remove_file(&tmp);
            Err(AppError::Io(format!("写入 {} 失败：{e}", path.display())))
        }
    }
}

/// 读取文本文件内容。
pub fn read_text(path: &Path) -> AppResult<String> {
    let bytes = std::fs::read(path)?;
    String::from_utf8(bytes)
        .map_err(|_| AppError::Parse(format!("文件不是合法的 UTF-8 文本：{}", path.display())))
}

/// 计算内容哈希（sha256 十六进制串）。
///
/// 用途：判断文件"是否真的变了"。
/// 只看修改时间不够——用户可能用工具把内容改回原样，或者某些同步工具会乱改时间戳；
/// 内容哈希是最可靠的判断依据。
pub fn content_hash(content: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 原子写能覆盖已有文件() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.md");
        std::fs::write(&p, "旧内容").unwrap();
        write_atomic(&p, "新内容").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "新内容");
        // 临时文件和备份文件都应被清理掉
        let leftovers: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with('.'))
            .collect();
        assert!(leftovers.is_empty(), "不该留下临时文件：{leftovers:?}");
    }

    #[test]
    fn 原子写新文件() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("b.md");
        write_atomic(&p, "内容").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "内容");
    }

    #[test]
    fn 哈希相同则内容相同() {
        assert_eq!(content_hash("abc"), content_hash("abc"));
        assert_ne!(content_hash("abc"), content_hash("abd"));
    }
}
