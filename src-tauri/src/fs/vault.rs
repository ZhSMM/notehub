//! 笔记库（Vault）的路径管理。
//!
//! 【在架构中的位置】`fs` 层的最外层，所有涉及文件路径的操作都要经过这里。
//!
//! 【初学者先看这里】这个文件存在的唯一理由是**安全**。
//! 笔记库里的相对路径最终会被拼成真实文件路径去读写磁盘，
//! 如果用户（或某个被劫持的外部输入）传进 `../../Windows/System32/config` 这种路径，
//! 应用就可能写到库外面去。所以这里做了两层防护：
//! 1. 语法层：拒绝绝对路径、拒绝 `..`、拒绝盘符前缀；
//! 2. 语义层：对已存在的路径做规范化（canonicalize）后再确认它仍在库根之下，
//!    这一层能挡住**符号链接**逃逸（语法上看路径是合法的，但实际指向库外）。
//!
//! 【用到的标准库 API】`Path::components()` 把路径拆成一个个成分
//! （`Normal` 普通名、`ParentDir` 即 `..`、`RootDir` 即根、`Prefix` 即 `C:`），
//! 按成分逐个检查是最不容易漏的做法。

use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

/// 笔记库：用户存放笔记的根目录。
#[derive(Debug, Clone)]
pub struct Vault {
    root: PathBuf,
}

/// 库内隐藏元数据目录名。它不会出现在目录树里，但用户能在文件管理器里看到。
pub const META_DIR: &str = ".notehub";

/// 索引数据库的文件名（放在库内的 `.notehub/` 目录）。
pub const INDEX_DB_NAME: &str = "index.db";

/// 日志文件名（放在库内的 `.notehub/` 目录，和索引库挨着）。
pub const LOG_FILE_NAME: &str = "notehub.log";

impl Vault {
    /// 打开（必要时创建）一个笔记库。
    ///
    /// 幂等：目录已存在就直接用，不存在则连同 `.notehub/` 一起创建。
    pub fn open(root: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(root)?;
        let meta = root.join(META_DIR);
        std::fs::create_dir_all(&meta)?;
        std::fs::create_dir_all(meta.join("trash"))?;
        Ok(Self {
            root: root.to_path_buf(),
        })
    }

    /// 库根目录。
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 库名（目录名）。
    pub fn name(&self) -> String {
        self.root
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "笔记库".to_string())
    }

    /// 库内元数据目录（放回收站、库级配置）。
    pub fn meta_dir(&self) -> PathBuf {
        self.root.join(META_DIR)
    }

    /// 回收站目录。删除的文件被"移动"到这里而不是真删，这样还能还原。
    pub fn trash_dir(&self) -> PathBuf {
        self.meta_dir().join("trash")
    }

    /// 索引数据库的完整路径：`<库根>/.notehub/index.db`。
    ///
    /// 【为什么索引放在库里面】
    ///   索引是**派生数据**（删了能从 Markdown 重建），但它是应用的一部分，
    ///   放在用户一眼就能看到的地方（自己的笔记库旁边）比藏在系统目录里好排查。
    ///   为了不让它污染 Git 仓库，应用会在库根自动维护一份 `.gitignore`，
    ///   把索引、日志、回收站排除掉——**只排除这些"每台设备都不一样"的东西**，
    ///   `.notehub/meta.json`（文件夹的稳定 ID）是用户数据，会照常提交。
    pub fn index_db_path(&self) -> PathBuf {
        self.meta_dir().join(INDEX_DB_NAME)
    }

    /// 日志文件路径：`<库根>/.notehub/notehub.log`。
    ///
    /// 【为什么日志和索引放在一起】
    ///   出问题时用户只需要看一个目录：索引说明"应用记住了什么"，
    ///   日志说明"应用刚才干了什么"。两个挨在一起，不用到处找。
    pub fn log_file_path(&self) -> PathBuf {
        self.meta_dir().join(LOG_FILE_NAME)
    }

    /// 把库内相对路径拼成绝对路径，并做安全检查。
    ///
    /// 只做语法检查，不要求目标存在（新建文件时目标本来就不存在）。
    pub fn resolve(&self, rel: &str) -> AppResult<PathBuf> {
        if rel.trim().is_empty() {
            return Err(AppError::InvalidPath("路径为空".into()));
        }
        // Windows 上路径可能带 `\` 或 `/`，统一成 `/` 再解析，避免两种分隔符混用绕过检查
        let normalized = rel.replace('\\', "/");
        let p = Path::new(&normalized);

        if p.is_absolute() {
            return Err(AppError::InvalidPath(format!(
                "不允许使用绝对路径：{rel}"
            )));
        }
        for comp in p.components() {
            match comp {
                // 普通文件名、`.`（当前目录）都安全
                Component::Normal(_) | Component::CurDir => {}
                // `..`、根目录、盘符前缀一律拒绝
                _ => {
                    return Err(AppError::InvalidPath(format!(
                        "路径包含非法成分：{rel}"
                    )))
                }
            }
        }
        Ok(self.root.join(p))
    }

    /// 解析一个**可能为空**的库内相对路径；空字符串表示**库根目录**。
    ///
    /// 【为什么需要这个单独的口子】
    /// "把东西放到库根"是合法的用户操作——导入时不指定目标文件夹、
    /// 把节点拖到顶层，都是这种情况。但 `resolve` 为了安全拒绝了空路径
    /// （空路径拼接后可能指向意料之外的位置），于是"库根"就无法表达。
    /// 这里单独处理：空路径**原样返回库根**，不做任何拼接，
    /// 所以既不会越界，也不用在每个调用点写 if/else。
    pub fn resolve_or_root(&self, rel: &str) -> AppResult<PathBuf> {
        if rel.trim().is_empty() {
            return Ok(self.root.clone());
        }
        self.resolve(rel)
    }

    /// 解析一个**已存在**的库内路径，并额外做符号链接逃逸检查。
    pub fn resolve_existing(&self, rel: &str) -> AppResult<PathBuf> {
        resolve_existing_under(&self.root, rel)
    }

    /// 把绝对路径转回库内相对路径（统一用正斜杠）。
    pub fn rel_path_of(&self, abs: &Path) -> AppResult<String> {
        let canon_root = self
            .root
            .canonicalize()
            .map_err(|e| AppError::Io(format!("无法访问库根目录：{e}")))?;
        let canon = abs.canonicalize().unwrap_or_else(|_| abs.to_path_buf());
        let rel = canon.strip_prefix(&canon_root).map_err(|_| {
            AppError::InvalidPath(format!("路径不在笔记库内：{}", abs.display()))
        })?;
        Ok(rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/"))
    }
    /// 计算**旧版本**用过的索引数据库文件名。
    ///
    /// 【为什么还需要它】
    ///   0.2.x 之前，索引库放在系统应用数据目录，文件名是"库路径的哈希"：
    ///   `notehub-<hex>.db`。升级之后索引改放在库内（`<库根>/.notehub/index.db`），
    ///   这个函数只用来**找到并搬走旧文件**，避免用户升级后要重建一次索引、
    ///   丢掉"最近打开"的历史记录。
    ///
    ///   用库路径的哈希做文件名，同一个库永远对应同一个索引文件。
    pub fn legacy_db_file_name(&self) -> String {
        use sha2::{Digest, Sha256};
        let mut hasher = Sha256::new();
        // Windows 上路径大小写不敏感，做规范化后再哈希，避免同一个库算出两个文件名
        let key = self.root.to_string_lossy().to_lowercase();
        hasher.update(key.as_bytes());
        let digest = hasher.finalize();
        let hex: String = digest[..4].iter().map(|b| format!("{b:02x}")).collect();
        format!("notehub-{hex}.db")
    }
}

/// 判断某个文件名/目录名是否应该被扫描器忽略。
///
/// 规则：
/// - 以 `.` 开头的是隐藏项（`.git`、`.notehub`、`.obsidian` 等）——跳过；
/// - 非 `.md` 文件不是笔记——跳过（图片等附件原样留在库里，但不由应用管理）；
/// - `node_modules` 之类的大目录——跳过。
pub fn should_ignore(name: &str, is_dir: bool) -> bool {
    if name.starts_with('.') {
        return true;
    }
    if is_dir && (name == "node_modules" || name == "target") {
        return true;
    }
    false
}

/// 判断路径是不是 Markdown 笔记文件。
pub fn is_markdown(path: &Path) -> bool {
    path.extension()
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

/// 解析一个**已存在**的库内路径，并额外做符号链接逃逸检查。
///
/// 【为什么要做成"自由函数"而不是只能通过 `Vault` 调用】
///   自定义协议 `nhasset://` 的处理函数里，我们只有"库根路径"这一个字符串
///   （协议回调是同步的，不方便去拿全局状态里那把锁）。
///   做成自由函数，它就能直接复用同一套安全检查，
///   也不用为了"读一个文件"去造一个 `Vault`——`Vault::open` 有创建目录的副作用，
///   而协议只是**读**，不该有副作用。
///
/// 规则：
/// - 只接受**相对路径**（`..`、绝对路径、盘符一律拒绝）；
/// - 目标必须**已存在**；
/// - 解析完的真实路径必须仍在库根底下（挡符号链接逃逸）。
pub fn resolve_existing_under(root: &Path, rel: &str) -> AppResult<PathBuf> {
    if rel.trim().is_empty() {
        return Err(AppError::InvalidPath("路径为空".into()));
    }
    let normalized = rel.replace('\\', "/");
    let p = Path::new(&normalized);
    if p.is_absolute() {
        return Err(AppError::InvalidPath(format!("不允许使用绝对路径：{rel}")));
    }
    for comp in p.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => {
                return Err(AppError::InvalidPath(format!("路径包含非法成分：{rel}")));
            }
        }
    }
    let joined = root.join(p);
    let canon_root = root
        .canonicalize()
        .map_err(|e| AppError::Io(format!("无法访问库根目录：{e}")))?;
    let canon = joined
        .canonicalize()
        .map_err(|e| AppError::Io(format!("无法访问 {rel}：{e}")))?;
    if !canon.starts_with(&canon_root) {
        return Err(AppError::InvalidPath(format!("路径指向库目录之外：{rel}")));
    }
    Ok(canon)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().expect("创建临时目录");
        let vault = Vault::open(dir.path()).expect("打开库");
        (dir, vault)
    }

    #[test]
    fn 解析正常相对路径() {
        let (_d, v) = temp_vault();
        let p = v.resolve("工作/周报.md").unwrap();
        assert!(p.ends_with("周报.md"));
    }

    #[test]
    fn 拒绝目录穿越() {
        let (_d, v) = temp_vault();
        // 这是路径穿越攻击的标准手法，必须被拦下
        assert!(v.resolve("../secret.txt").is_err());
        assert!(v.resolve("工作/../../secret.txt").is_err());
        assert!(v.resolve("..\\secret.txt").is_err());
    }

    #[test]
    fn 拒绝绝对路径与盘符() {
        let (_d, v) = temp_vault();
        assert!(v.resolve("C:/Windows/system32").is_err());
        assert!(v.resolve("/etc/passwd").is_err());
    }

    #[test]
    fn 忽略隐藏文件与非markdown() {
        assert!(should_ignore(".git", true));
        assert!(should_ignore(".notehub", true));
        assert!(should_ignore("node_modules", true));
        assert!(!should_ignore("工作", true));
        assert!(is_markdown(Path::new("a.md")));
        assert!(is_markdown(Path::new("a.MD")));
        assert!(!is_markdown(Path::new("a.txt")));
    }
}
