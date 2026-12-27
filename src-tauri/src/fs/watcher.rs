//! 文件监听：用户在别的编辑器里改了笔记，界面要能自动跟上。
//!
//! 【初学者先看这里】监听器的运作方式是"操作系统通知我们"：
//! 当磁盘上某个文件变了，Windows 会通过 `ReadDirectoryChangesW` 之类的机制
//! 通知到监听器。我们拿到通知后不能立刻干活——
//! 保存一个文件可能触发"创建 + 修改 + 属性变化"**一串**事件。
//!
//! 所以这里做了**防抖（debounce）**：
//! 收到第一个事件后等 600 毫秒，把这段时间内来的事件全部合并，
//! 然后只做一次重新扫描。
//!
//! 【为什么要重新扫描而不是只处理这一个文件】
//! 因为文件系统里的变化可能很复杂：用户可能重命名了文件夹、删除了整棵目录、
//! 移动了文件。重新扫描虽然"笨"，但绝对不会漏。

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use notify::{EventKind, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager};

use crate::events::{TREE_CHANGED, TreeChanged};
use crate::fs::scanner::{self, ScanOptions};
use crate::fs::vault::META_DIR;
use crate::state::AppState;

/// 判断一个路径是不是"应用自己的地盘"（**库根**下的 `.notehub/`）。
///
/// 【为什么必须有这个函数】
///   监听器是**递归**监听整个库根的。索引数据库（`<库根>/.notehub/index.db`）
///   现在就在库里面，而应用每次写索引都会改这个文件——
///   如果不过滤，就会形成死循环：
///   **写索引 → 触发文件事件 → 重新扫描 → 再写索引 → 再触发事件……**
///   表现是 CPU 100% 占用、日志刷屏、界面卡死。
///
///   所以这里显式排除"库根下的 `.notehub/`"。
///
/// 【注意只排除库根这一层】
///   子文件夹里也有 `.notehub/meta.json`（侧车文件，存文件夹的 UUID），
///   那是**用户数据**，不该被忽略。所以判断条件是
///   "路径以 `<库根>/.notehub` 开头"，而不是"路径里含有 `.notehub`"。
pub fn is_app_meta_path(root: &Path, path: &Path) -> bool {
    path.starts_with(root.join(META_DIR))
}

/// 启动监听线程。
///
/// 【为什么放在独立线程而不是 async 任务】
/// 监听器的 API 是阻塞式的（`recv()` 会一直等），
/// 塞进 async 运行时会让一个 worker 线程永远占着。
/// 用普通线程更合适。
pub fn spawn(app: AppHandle, root: PathBuf) {
    // 库根的 `.notehub/` 目录是"应用自己的地盘"：
    // 索引数据库（index.db）、日志（notehub.log）、回收站（trash/）都在里面。
    // 不忽略它就会形成"写索引 → 触发扫描 → 再写索引"的死循环。
    let root_meta_dir = root.join(META_DIR);

    std::thread::spawn(move || {
        let (tx, rx) = mpsc::channel();

        let mut watcher = match notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let _ = tx.send(res);
        }) {
            Ok(w) => w,
            Err(e) => {
                tracing::error!("创建文件监听器失败：{e}");
                return;
            }
        };

        if let Err(e) = watcher.watch(&root, RecursiveMode::Recursive) {
            tracing::error!("监听 {:?} 失败：{e}", root);
            return;
        }
        tracing::info!("已开始监听笔记库：{:?}", root);

        while let Ok(res) = rx.recv() {
            match res {
                Ok(event) => {
                    // "访问"事件（读文件）不用管，只关心内容变化
                    if matches!(event.kind, EventKind::Access(_)) {
                        continue;
                    }
                    // 应用自己的地盘（库根的 .notehub/：索引库、日志、回收站）不关心。
                    // 不加这一句就会形成"写索引 → 触发扫描 → 再写索引"的死循环。
                    if event.paths.iter().any(|p| p.starts_with(&root_meta_dir)) {
                        continue;
                    }
                }
                Err(err) => {
                    // notify 8 里回调收到的是单个错误对象，不是错误列表
                    tracing::warn!("文件监听报错：{err}");
                }
            }

            // 防抖：等一会儿，把这期间的事件合并掉
            std::thread::sleep(Duration::from_millis(600));
            while rx.try_recv().is_ok() {}

            // 重新扫描并同步索引
            let state = app.state::<AppState>();
            let inner = state.lock();
            let (Some(vault), Some(db)) = (&inner.vault, &inner.db) else {
                continue;
            };
            let opts = ScanOptions {
                write_back_ids: inner.settings.write_back_ids,
            };
            match scanner::scan(vault, db, &opts) {
                Ok(report) => {
                    let changed = report.added + report.updated + report.removed;
                    if changed > 0 {
                        tracing::info!("检测到外部改动，已同步 {changed} 个节点");
                        let _ = app.emit(TREE_CHANGED, TreeChanged::all());
                    }
                }
                Err(e) => tracing::error!("重新扫描失败：{e}"),
            }
        }
    });
}
