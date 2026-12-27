//! 自动维护笔记库根目录的 `.gitignore`。
//!
//! 【在架构中的位置】`fs` 层的一个小工具，被 `commands::vault::open_vault_impl` 调用。
//!
//! 【为什么要自动写 `.gitignore`】
//! 索引数据库和日志现在放在**用户自己的笔记库**里（`<库根>/.notehub/`）。
//! 这带来一个副作用：如果用户的笔记库用 Git 管理，那些文件会被 Git 当成"改动"，
//! 而且索引数据库是**二进制文件**，进了 Git 历史很难看、很难合并
//! （每台设备的索引内容都不一样，合并必然冲突）。
//!
//! 所以打开库的时候，应用顺手在库根维护一段 `.gitignore` 规则，
//! 把"每台设备都不一样的本地状态"排除掉。
//!
//! 【关键取舍：只忽略"系统状态"，不忽略"用户数据"】
//! `.notehub/` 目录里其实有两类东西，必须区别对待：
//!
//! | 文件 | 性质 | 要不要提交到 Git |
//! | --- | --- | --- |
//! | `index.db` / `-wal` / `-shm` | 索引（派生数据，每台设备不同） | **忽略** |
//! | `notehub.log` | 日志（每台设备不同） | **忽略** |
//! | `trash/` | 回收站（临时垃圾） | **忽略** |
//! | `meta.json` | **用户数据**：文件夹的稳定 ID、图标、排序 | **要提交** |
//!
//! `meta.json` 千万别忽略：它存着文件夹的 UUID（§D2），
//! 换设备后如果 ID 变了，双链和书签就会失效。
//!
//! 【绝不覆盖用户已有的 `.gitignore`】
//! 用户的 `.gitignore` 可能有他自己的规则（比如 Obsidian 用户常写的
//! `*.trash/`），直接覆盖会毁掉他们的配置。所以这里只做两件事：
//! 1. 文件不存在 → 新建；
//! 2. 文件存在 → **只替换我们自己那一段**（用标记行框起来），其余原样保留。

use crate::error::AppResult;
use crate::fs::atomic::write_atomic;
use crate::fs::vault::Vault;

/// 标记这一段是应用维护的（开头行）。
pub const MARKER_BEGIN: &str = "# >>> NoteHub 自动维护 >>>";

/// 标记这一段是应用维护的（结尾行）。
pub const MARKER_END: &str = "# <<< NoteHub 自动维护 <<<";

/// 需要被忽略的路径（相对于库根）。
///
/// 注意这里**没有** `.notehub/meta.json`——它是用户数据，要提交。
pub const IGNORED_ENTRIES: &[&str] = &[
    ".notehub/index.db",
    ".notehub/index.db-wal",
    ".notehub/index.db-shm",
    ".notehub/notehub.log",
    ".notehub/trash/",
];

/// 生成本应用的规则块。
///
/// 【为什么块末尾不带换行】
///   拼接时由调用方统一决定换行，这样"替换已有的块"和"追加一个新块"
///   两种路径产出的文件内容完全一致——**幂等**是这里最重要的性质：
///   每次打开库都跑一遍这个函数，不能让 `.gitignore` 每次都多一行空行。
fn build_block() -> String {
    let mut block = String::new();
    block.push_str(MARKER_BEGIN);
    block.push('\n');
    block.push_str("# 下面这些是 NoteHub 的**本地状态**：索引数据库、日志、回收站。\n");
    block.push_str("# 每台设备上的内容都不一样（索引是二进制文件，合并必然冲突），\n");
    block.push_str("# 所以不应该提交到版本库。\n");
    block.push_str("#\n");
    block.push_str("# 注意：meta.json 是**用户数据**（文件夹的稳定 ID），\n");
    block.push_str("# 它需要跟着笔记一起提交，所以这里没有忽略它。\n");
    for entry in IGNORED_ENTRIES {
        block.push_str(entry);
        block.push('\n');
    }
    // 结束标记：块以它结尾，**不带尾部换行**（拼接时统一处理换行）
    block.push_str(MARKER_END);
    block
}

/// 确保库根有一份包含 NoteHub 规则的 `.gitignore`。
///
/// 幂等：重复调用不会重复添加同一段规则，也不会覆盖用户自己的内容。
pub fn ensure_vault_gitignore(vault: &Vault) -> AppResult<()> {
    let path = vault.root().join(".gitignore");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let block = build_block();

    let updated = match find_block(&existing) {
        // 已经有一段我们的规则 → 整段替换（保证规则是最新的，比如以后新增了文件类型）
        Some((start, end)) => {
            let prefix = &existing[..start];
            // 标记之后的内容是用户自己写的，原样保留
            let suffix = existing[end..].trim_start_matches('\n');
            format!("{prefix}{block}\n{suffix}")
        }
        // 没有 → 追加到末尾
        None => {
            let head = existing.trim_end_matches('\n');
            if head.is_empty() {
                format!("{block}\n")
            } else {
                format!("{head}\n{block}\n")
            }
        }
    };

    if updated == existing {
        // 内容已经是最新的，一个字节都不用动
        return Ok(());
    }
    write_atomic(&path, &updated)
}

/// 在文本里找出应用维护的那一段，返回它的起止字节位置。
///
/// 找不到返回 `None`；找到了但**没有结束标记**（用户手改坏了）也返回 `None`——
/// 这种情况下宁可再追加一段，也别去动用户写了一半的内容。
fn find_block(text: &str) -> Option<(usize, usize)> {
    let start = text.find(MARKER_BEGIN)?;
    let after = start + MARKER_BEGIN.len();
    let end_rel = text[after..].find(MARKER_END)?;
    let end = after + end_rel + MARKER_END.len();
    Some((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 没有gitignore时会新建() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        ensure_vault_gitignore(&vault).unwrap();

        let content = std::fs::read_to_string(dir.path().join(".gitignore")).unwrap();
        assert!(content.contains(MARKER_BEGIN));
        assert!(content.contains(".notehub/index.db"));
        assert!(content.contains(".notehub/notehub.log"));
        assert!(content.contains(".notehub/trash/"));
    }

    #[test]
    fn 用户已有的规则不会被覆盖() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let path = dir.path().join(".gitignore");
        std::fs::write(&path, "# 我的规则\n*.trash/\n").unwrap();

        ensure_vault_gitignore(&vault).unwrap();

        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("# 我的规则"));
        assert!(content.contains("*.trash/"));
        assert!(content.contains(MARKER_BEGIN));
    }

    #[test]
    fn 重复调用不会重复添加() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        ensure_vault_gitignore(&vault).unwrap();
        let first = std::fs::read_to_string(dir.path().join(".gitignore")).unwrap();

        ensure_vault_gitignore(&vault).unwrap();
        let second = std::fs::read_to_string(dir.path().join(".gitignore")).unwrap();

        assert_eq!(first, second, "第二次调用不应该改动文件");
        assert_eq!(second.matches(MARKER_BEGIN).count(), 1);
    }

    #[test]
    fn 侧车meta_json不会被忽略() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        ensure_vault_gitignore(&vault).unwrap();

        let content = std::fs::read_to_string(dir.path().join(".gitignore")).unwrap();
        // 只看**规则行**（非注释、非空行）——注释里提到 meta.json 是正常的
        let rules: Vec<&str> = content
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .collect();
        assert!(
            !rules.iter().any(|r| r.contains("meta.json")),
            "侧车是用户数据，不能出现在忽略规则里：{rules:?}"
        );
        // 也不能用「整目录忽略」这种写法（那会把 meta.json 一起忽略掉）
        assert!(
            !rules.iter().any(|r| r.contains(".notehub/*")),
            "不能整目录忽略：{rules:?}"
        );
    }
}
