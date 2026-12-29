//! 导入导出服务。
//!
//! 【为什么需要导出】
//! 笔记是用户的文件，用户随时可能想把某篇笔记发给别人、
//! 或者把整个库搬到另一台机器。导出成**标准 markdown / ZIP**，
//! 才能保证这些事在 NoteHub 之外也做得成。
//!
//! 【导入的 id 冲突】
//! 导入的笔记可能带着原来的 `id`，而库里已经有同 id 的笔记了。
//! 这时必须**重新分配 id**（并在文件里改写），否则两篇笔记会共享一个 UUID，
//! 后面重命名、书签、双链全都会串。
//!
//! 具体的 id 冲突处理交给扫描器（`fs::scanner`）——
//! 它本来就要处理"外部新建的文件"这个场景，逻辑是现成的，
//! 导入只要把文件放对位置，再触发一次扫描即可。

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::fs::atomic;
use crate::fs::parser;
use crate::fs::scanner::{self, ScanOptions};
use crate::fs::vault::Vault;
use crate::models::dto::{ExportFormat, ImportReport};

/// 导出选中的节点。
///
/// - `ExportFormat::Md`：只支持一篇笔记，导出成单个 .md 文件（原样保留 front-matter）；
/// - `ExportFormat::Zip`：导出子树或整库，保留目录结构。
///
/// 返回实际写入的路径。
pub fn export(
    vault: &Vault,
    db: &Connection,
    uids: &[String],
    format: ExportFormat,
    dest: &Path,
) -> AppResult<String> {
    if uids.is_empty() {
        return Err(AppError::InvalidPath("没有选择要导出的内容".into()));
    }

    let mut files: Vec<(String, PathBuf)> = Vec::new();
    for uid in uids {
        collect_files(vault, db, uid, &mut files)?;
    }
    if files.is_empty() {
        return Err(AppError::InvalidPath("选中的内容里没有可导出的文件".into()));
    }

    match format {
        ExportFormat::Md => {
            if files.len() != 1 {
                return Err(AppError::InvalidPath(
                    "导出为 .md 时只能选一篇笔记".into(),
                ));
            }
            let content = atomic::read_text(&files[0].1)?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)?;
            }
            atomic::write_atomic(dest, &content)?;
        }
        ExportFormat::Zip => {
            write_zip(&files, dest)?;
        }
    }
    Ok(dest.to_string_lossy().to_string())
}

/// 收集节点下的所有文件（笔记 + 文件夹里的所有笔记 + 笔记旁边的素材）。
///
/// 第二个返回值是"打包时用的相对路径前缀"，保证目录结构被保留。
fn collect_files(
    vault: &Vault,
    db: &Connection,
    uid: &str,
    out: &mut Vec<(String, PathBuf)>,
) -> AppResult<()> {
    let node = crate::db::repo::node_repo::get_by_uid(db, uid)?
        .ok_or_else(|| AppError::NotFound(format!("节点不存在：{uid}")))?;
    match node.kind {
        1 => {
            let abs = vault.resolve(&node.rel_path)?;
            out.push((node.rel_path.clone(), abs));
            // 笔记旁边的 `assets/` 目录也要一起导出，
            // 否则导出的 Markdown 里的图片引用全成了死链。
            collect_assets(vault, &node.rel_path, out);
        }
        _ => {
            let children = crate::db::repo::node_repo::list_children(db, Some(uid))?;
            for child in children {
                collect_files(vault, db, &child.uid, out)?;
            }
        }
    }
    Ok(())
}

/// 把一篇笔记**同级**的 `assets/` 目录里的文件收集进来。
///
/// 【为什么是"同级"】
///   素材约定放在笔记旁边的 `assets/` 里（`工作/assets/`），
///   Markdown 引用写的是相对路径 `assets/x.png`，
///   所以导出的 ZIP 里必须保持同样的相对位置，图片才不会断链。
///
/// 【为什么整个目录都带走，而不是只带走被引用的那几张】
///   要判断"哪张图被引用"就得解析 Markdown，还要处理各种写法，
///   容易漏。而 `assets/` 本来就是应用管理的目录，整个带走行为可预期、
///   也不会丢东西。多带几张没人引用的图，代价只是几 KB。
fn collect_assets(vault: &Vault, note_rel_path: &str, out: &mut Vec<(String, PathBuf)>) {
    let dir_rel = match note_rel_path.rfind('/') {
        Some(idx) => format!("{}/{}", &note_rel_path[..idx], crate::fs::asset::ASSETS_DIR),
        None => crate::fs::asset::ASSETS_DIR.to_string(),
    };
    let dir_abs = match vault.resolve(&dir_rel) {
        Ok(p) => p,
        Err(_) => return,
    };
    if !dir_abs.is_dir() {
        return;
    }
    // 只取一层（assets/ 里通常是平铺的图片文件）
    let Ok(entries) = std::fs::read_dir(&dir_abs) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        out.push((format!("{dir_rel}/{name}"), path));
    }
}

/// 把指定内容**另存**为一个新文件（**不改动**原笔记）。
///
/// 【用途：处理"外部修改冲突"】
///   用户在 VSCode 里改了同一篇笔记，应用这边的编辑框里也有未保存的改动。
///   这时用户可以选择"把我的版本另存到别处"——两边的改动都保住了。
///
/// 【和 `export` 的区别】
///   `export` 导出的是**磁盘上**的内容；这个函数写的是**调用方给的内容**
///   （通常是编辑框里那份还没保存的）。两者不是一回事。
///
/// 返回实际写入的路径。
pub fn save_note_as(
    db: &Connection,
    uid: &str,
    content: &str,
    dest: &Path,
) -> AppResult<String> {
    // 确认这篇笔记确实存在（防止前端传了乱七八糟的 uid）
    if crate::db::repo::node_repo::get_by_uid(db, uid)?.is_none() {
        return Err(AppError::NotFound(format!("笔记不存在：{uid}")));
    }

    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    atomic::write_atomic(dest, content)?;
    Ok(dest.to_string_lossy().to_string())
}

/// 把文件列表写成 ZIP。
///
/// 【ZIP 里的路径 = 库内相对路径】
/// 也就是说导出"项目"这个文件夹，得到的是 `项目/需求.md`、`项目/设计.md`，
/// 解压出来还是完整的目录结构。
/// （曾经在这里做过"去掉公共前缀"的处理，结果把 `项目/` 也砍掉了，
///   目录结构被拍平——用户解压后所有文件都堆在根目录。）
fn write_zip(files: &[(String, PathBuf)], dest: &Path) -> AppResult<()> {
    use zip::write::SimpleFileOptions;

    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file = std::fs::File::create(dest)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    for (rel, abs) in files {
        // 库内相对路径用的是正斜杠，ZIP 规范也要求正斜杠
        let name = rel.replace('\\', "/");
        zip.start_file(name, options)?;
        let content = atomic::read_text(abs)?;
        zip.write_all(content.as_bytes())?;
    }
    zip.finish()?;
    Ok(())
}

/// 导入文件（.md 或 .zip）到指定目录。
///
/// 步骤：
/// 1. 把源文件复制到目标目录（同名自动加序号，绝不覆盖用户的文件）；
/// 2. 触发一次扫描，让扫描器统一处理 id 冲突、回写 UUID、建索引。
pub fn import(
    vault: &Vault,
    db: &Connection,
    paths: &[PathBuf],
    target_uid: Option<&str>,
) -> AppResult<ImportReport> {
    // 目标目录。target_uid = None 表示"放到库根"
    let target_rel = match target_uid {
        Some(uid) => crate::db::repo::node_repo::get_by_uid(db, uid)?
            .map(|n| n.rel_path)
            .ok_or_else(|| AppError::NotFound(format!("目标节点不存在：{uid}")))?,
        None => String::new(),
    };
    let target_dir = vault.resolve_or_root(&target_rel)?;
    std::fs::create_dir_all(&target_dir)?;

    let mut report = ImportReport {
        imported: 0,
        renamed: 0,
        skipped: 0,
        errors: Vec::new(),
    };

    let mut staged: Vec<PathBuf> = Vec::new();

    for path in paths {
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        match ext.as_str() {
            "md" => {
                match copy_into(&target_dir, path) {
                    Ok(new_path) => {
                        if has_id_conflict(db, &new_path)? {
                            report.renamed += 1;
                        }
                        staged.push(new_path);
                        report.imported += 1;
                    }
                    Err(e) => report.errors.push(format!("{}：{e}", path.display())),
                }
            }
            "zip" => {
                match extract_zip(path) {
                    Ok(dir) => {
                        // 【注意】`import_dir` 内部已经把数量累加进 report 了，
                        // 这里**不能**再 `report.imported += count`，
                        // 否则一次导入会被算成两次（前面踩过这个坑）。
                        match import_dir(db, &target_dir, &dir, &mut report) {
                            Ok(_) => {}
                            Err(e) => report.errors.push(format!("{}：{e}", path.display())),
                        }
                        // 清理临时目录
                        let _ = std::fs::remove_dir_all(&dir);
                    }
                    Err(e) => report.errors.push(format!("{}：{e}", path.display())),
                }
            }
            _ => {
                report.skipped += 1;
            }
        }
    }

    // 触发扫描：统一处理 id 冲突、UUID 回写、FTS 索引
    let opts = ScanOptions::default();
    scanner::scan(vault, db, &opts)?;
    let _ = staged;

    Ok(report)
}

/// 把解压后的目录整体导入（保留子目录结构）。
///
/// 【图片也会一起导入】
///   导出的 ZIP 里 `assets/` 目录和 `.md` 是平级的，
///   这里的递归天然会走到 `assets/` 里，所以只要在"文件"分支里
///   也接受图片文件，图片就会落到和 Markdown 引用匹配的位置上。
fn import_dir(
    db: &Connection,
    target_dir: &Path,
    source_dir: &Path,
    report: &mut ImportReport,
) -> AppResult<u32> {
    let mut count = 0;
    // 同名素材被改名时的对照表：(原文件名, 新文件名)
    let mut renames: Vec<(String, String)> = Vec::new();
    // 本目录里刚导入的笔记（改名后要回头改写它们里面的图片引用）
    let mut imported_notes: Vec<PathBuf> = Vec::new();

    for entry in std::fs::read_dir(source_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            let sub_target = target_dir.join(entry.file_name());
            std::fs::create_dir_all(&sub_target)?;
            count += import_dir(db, &sub_target, &path, report)?;
        } else if path
            .extension()
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false)
        {
            match copy_into(target_dir, &path) {
                Ok(new_path) => {
                    // 源文件的 id 如果已被占用，扫描器会重新分配并写回文件
                    if has_id_conflict(db, &new_path)? {
                        report.renamed += 1;
                    }
                    report.imported += 1;
                    count += 1;
                    imported_notes.push(new_path);
                }
                Err(e) => report.errors.push(format!("{}：{e}", path.display())),
            }
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(crate::fs::asset::is_allowed_ext)
            .unwrap_or(false)
        {
            // 图片素材：同名时加序号，**并记下改名**，
            // 因为笔记里的 `![](assets/x.png)` 也要跟着改。
            match copy_asset_into(target_dir, &path) {
                Ok((old_name, new_name)) => {
                    if old_name != new_name {
                        renames.push((old_name, new_name));
                    }
                }
                Err(e) => report.errors.push(format!("{}：{e}", path.display())),
            }
        }
    }

    // 素材改名后，把同目录笔记里的引用一并改掉，否则图片就断了
    if !renames.is_empty() {
        for note in &imported_notes {
            if let Err(e) = rewrite_asset_refs(note, &renames) {
                report.errors.push(format!("{}：{e}", note.display()));
            }
        }
    }
    Ok(count)
}

/// 复制一张素材到目标目录，同名时加序号。
///
/// 返回 `(原文件名, 落盘后的文件名)`；没冲突时两者相同。
fn copy_asset_into(target_dir: &Path, source: &Path) -> AppResult<(String, String)> {
    let old_name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let target = crate::fs::asset::unique_path(target_dir, &old_name);
    std::fs::create_dir_all(target_dir)?;
    std::fs::copy(source, &target)?;
    let new_name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(old_name.clone());
    Ok((old_name, new_name))
}

/// 把笔记里的图片引用改成新名字。
///
/// 改的是 `assets/旧名` → `assets/新名` 这种形式；
/// 用户写 `![](assets/x.png)` 或 `![](./assets/x.png)` 都能覆盖到。
fn rewrite_asset_refs(note: &Path, renames: &[(String, String)]) -> AppResult<()> {
    let mut content = atomic::read_text(note)?;
    let mut changed = false;
    for (old, new) in renames {
        let from = format!("assets/{old}");
        let to = format!("assets/{new}");
        if content.contains(&from) {
            content = content.replace(&from, &to);
            changed = true;
        }
    }
    if changed {
        atomic::write_atomic(note, &content)?;
    }
    Ok(())
}

/// 判断文件里的 id 是否已经被库里的其它笔记占用。
fn has_id_conflict(db: &Connection, path: &Path) -> AppResult<bool> {
    let content = atomic::read_text(path)?;
    let parsed = parser::parse(&content);
    let Some(meta) = parsed.meta.as_ref() else {
        return Ok(false);
    };
    let Some(id) = parser::get_str(meta, "id").filter(|s| !s.is_empty()) else {
        return Ok(false);
    };
    Ok(crate::db::repo::node_repo::get_by_uid(db, &id)?.is_some())
}

/// 把一个文件复制进目标目录，文件名冲突时自动加序号。
///
/// 【坑一：序号必须加在扩展名之前】
/// 如果直接对 "笔记.md" 整个文件名调用 `unique_slug`，会得到 "笔记.md (2)"——
/// 它的扩展名变成了 "md (2)"，而扫描器的 `is_markdown` 只认扩展名恰好是 "md" 的文件，
/// 于是这个文件**永远不会被索引**，导入的笔记会"凭空消失"。
/// 正确顺序是：拆主干 → 加序号 → 拼回扩展名。
///
/// 【坑二：查重也要拿主干比】
/// 目录里已有的是 "笔记.md"，而 `unique_slug` 拿到的是 "笔记"，
/// 两者永远不相等，唯一性检查形同虚设，会**直接覆盖用户的文件**。
/// 所以查重列表也必须先去掉扩展名。
fn copy_into(target_dir: &Path, source: &Path) -> AppResult<PathBuf> {
    let file_name = source
        .file_name()
        .ok_or_else(|| AppError::InvalidPath("源文件没有文件名".into()))?
        .to_string_lossy()
        .to_string();
    std::fs::create_dir_all(target_dir)?;

    let (stem, ext) = split_md_ext(&file_name);

    // 目标目录里**已有 markdown 文件的主干**，用来查重
    let existing: Vec<String> = std::fs::read_dir(target_dir)?
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| split_md_ext(n).1 == ".md")
        .map(|n| split_md_ext(&n).0)
        .collect();

    let final_name = format!("{}{}", parser::unique_slug(&stem, &existing), ext);

    let dest = target_dir.join(&final_name);
    std::fs::copy(source, &dest)?;
    Ok(dest)
}

/// 把文件名拆成（主干，扩展名）。
///
/// 只有 `.md`（大小写不敏感）才被认为带扩展名；
/// 其它文件（`报告.txt`、`README`）整体当作主干，扩展名为空。
fn split_md_ext(name: &str) -> (String, String) {
    match name.rsplit_once('.') {
        Some((stem, ext)) if ext.eq_ignore_ascii_case("md") => {
            (stem.to_string(), ".md".to_string())
        }
        _ => (name.to_string(), String::new()),
    }
}

/// 解压 ZIP 到临时目录。
fn extract_zip(path: &Path) -> AppResult<PathBuf> {
    let temp_dir = std::env::temp_dir().join(format!("notehub-import-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir_all(&temp_dir)?;

    let file = std::fs::File::open(path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        // 只取文件，跳过目录条目
        if entry.is_dir() {
            continue;
        }
        // 【安全】解压时必须挡住 "zip slip"：
        // 恶意 ZIP 里的文件名可能是 "../../evil.exe"，直接拼路径会写到目标目录外面。
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let out_path = temp_dir.join(&rel);
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf)?;
        std::fs::write(&out_path, &buf)?;
    }
    Ok(temp_dir)
}
