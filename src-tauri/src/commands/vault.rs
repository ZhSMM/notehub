//! 笔记库相关的命令：打开、查询信息、重建索引。

use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::pool;
use crate::error::AppResult;
use crate::events::{TREE_CHANGED, VAULT_OPENED, TreeChanged};
use crate::fs::scanner::ScanOptions;
use crate::fs::vault::Vault;
use crate::fs::watcher;
use crate::models::dto::{ReindexReport, VaultInfo};
use crate::state::AppState;

/// 打开（或创建）一个笔记库，并建立索引。
///
/// 【初学者先看这里】这个命令做了四件事：
/// 1. 打开目录、创建 `.notehub` 元数据目录；
/// 2. 打开索引数据库（放在**库自己的** `.notehub/index.db`）；
/// 3. 扫描整个笔记库，把磁盘上的文件同步进索引；
/// 4. 接上日志文件 + 在库根维护一份 `.gitignore`。
///
/// 第 3 步可能要扫几千个文件，所以放到**后台线程**里做，
/// 不然界面会卡住。
#[tauri::command]
pub async fn open_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<VaultInfo> {
    open_vault_impl(&app, &state, &path).await
}

/// 打开笔记库的核心实现。
///
/// 【为什么单独抽出来】
/// 命令层和"启动时用命令行参数打开"需要复用同一套逻辑，
/// 但命令层拿到的是 `State<'_, AppState>`，启动钩子里拿到的是 `&AppState`。
/// 这里统一收 `&AppState`，两种场景都能用（Deref 转换是自动的）。
pub async fn open_vault_impl(
    app: &AppHandle,
    state: &crate::state::AppState,
    path: &str,
) -> AppResult<VaultInfo> {
    let root = PathBuf::from(path);
    let vault = Vault::open(&root)?;

    // 索引数据库放在**用户自己的笔记库里**：`<库根>/.notehub/index.db`。
    //
    // `legacy_dir` 是旧版本（0.2.x 之前）放索引的位置。
    // 如果那边有旧索引，就复制过来——用户不用等重建、也不会丢"最近打开"的历史。
    let legacy_dir = app.path().app_data_dir().ok();
    let db = pool::open(&vault, legacy_dir.as_deref())?;

    let opts = ScanOptions::default();
    let started = std::time::Instant::now();

    // 扫描是重活，放后台线程；vault 和 db 一起移进去，算完再拿回来
    let scan_vault = vault.clone();
    let handle = tauri::async_runtime::spawn_blocking(move || {
        let report = crate::fs::scanner::scan(&scan_vault, &db, &opts);
        (db, report)
    });
    let (db, report) = handle
        .await
        .map_err(|e| crate::error::AppError::unknown(format!("扫描任务失败：{e}")))?;
    report?;

    // 日志改写进这个库：`<库根>/.notehub/notehub.log`。
    //
    // 【为什么放在开库之后】
    //   启动时还不知道用户要打开哪个库。接上之后，日志和索引就在同一个目录，
    //   用户排查问题时只需要看一个文件夹。
    //
    //   失败**不能**影响开库：日志只是辅助功能，没有它应用照样能用。
    //
    // 【注意顺序】必须在把 vault 移进全局状态**之前**做——
    // 移进去之后 `vault` 就被 move 走了，这里再用就得 clone。
    if let Err(e) = crate::logging::attach_to_vault(&vault) {
        tracing::warn!("打开日志文件失败：{e}");
    }

    // 在库根维护一份 `.gitignore`，把索引库、日志、回收站排除出版本库。
    //
    // 【为什么必须做】
    //   索引数据库是二进制文件，每台设备的内容都不一样，
    //   进了 Git 历史既难看又必然冲突。所以开库时顺手排除掉。
    //
    //   同样失败不影响开库：用户没开 Git 的话，这个文件根本用不上。
    if let Err(e) = crate::fs::gitignore::ensure_vault_gitignore(&vault) {
        tracing::warn!("生成 .gitignore 失败：{e}");
    }

    // 注意：这里**不能**持有锁跨 await，所以先加锁写入状态、再立刻释放
    {
        let mut inner = state.lock();
        inner.vault = Some(vault);
        inner.db = Some(db);
    }

    // 把库根路径同步给自定义协议 `nhasset://`。
    //
    // 【为什么单独同步一份】
    //   协议回调是同步的，而全局状态里那把锁在别的命令跑着的时候会被占着，
    //   在协议里等锁有死锁风险。协议自己缓存一份库根路径，读它只需极短的时间。
    crate::asset_protocol::set_vault_root(Some(root.clone()));

    // 启动文件监听：用户在 VSCode 里改了别的笔记时，界面能自动刷新
    watcher::spawn(app.clone(), root);

    // 自动清理超过保留期的回收站条目。
    //
    // 【为什么在开库时做】
    //   回收站的保留期是一个"时间到了就清理"的策略，
    //   而应用**不一定**常驻运行（可能几天才开一次）。
    //   所以清理的触发点选在"打开笔记库"——这是用户一定会在意的时间点，
    //   而且此刻数据库和磁盘都是刚同步过的，状态最干净。
    //
    //   清理失败**不能**影响开库：清理只是 housekeeping，
    //   失败了顶多多留几个文件在回收站里，不该让用户打不开自己的笔记。
    {
        let inner = state.lock();
        let days = inner.settings.trash_retention_days;
        if days > 0 {
            if let (Some(vault), Some(db)) = (&inner.vault, &inner.db) {
                match crate::services::note_service::purge_expired_trash(vault, db, days) {
                    Ok(n) if n > 0 => {
                        tracing::info!("已自动清理 {n} 个超过 {days} 天的回收站条目")
                    }
                    Ok(_) => {}
                    Err(e) => tracing::warn!("自动清理过期回收站条目失败：{e}"),
                }
            }
        }
    }

    tracing::info!("已打开笔记库，扫描耗时 {} ms", started.elapsed().as_millis());
    // 刚刚把库写进状态里，这里一定能取到；取不到说明逻辑有 bug
    let info = vault_info(&state.lock())?;

    // 广播"库已打开"。
    //
    // 【为什么必须广播】命令行启动时开库是**异步**的，
    // 而前端的启动流程是"查一次当前库"。如果查询发生在开库完成之前，
    // 前端会拿到 null，然后永远停在欢迎页——因为没有任何东西会再告诉它"库开了"。
    // 有了这个事件，前端只要订阅着就能等到通知。
    let _ = app.emit(VAULT_OPENED, info.clone());

    Ok(info)
}

/// 组装库信息（打开成功后调用）。
fn vault_info(state: &crate::state::AppStateInner) -> AppResult<VaultInfo> {
    let (Some(vault), Some(db)) = (&state.vault, &state.db) else {
        return Err(crate::error::AppError::unknown("打开笔记库后状态异常"));
    };
    let (node_count, note_count) = crate::db::repo::node_repo::count_nodes(db)?;
    Ok(VaultInfo {
        path: vault.root().to_string_lossy().to_string(),
        name: vault.name(),
        node_count,
        note_count,
        indexed_at: crate::fs::parser::now_ms(),
    })
}

/// 获取当前笔记库的信息。**没打开库时返回 null**（前端据此显示欢迎页）。
///
/// 【为什么是同步函数】命令层有两种写法：`async fn` 和普通 `fn`。
/// Tauri 都支持。选择标准很简单——**会不会阻塞**：
/// 这里只是一次极快的数据库计数，同步函数就够了；
/// 而扫描几千个文件那种重活，才需要放进 `spawn_blocking` 里异步做。
#[tauri::command]
pub fn get_vault_info(state: State<'_, AppState>) -> AppResult<Option<VaultInfo>> {
    let inner = state.lock();
    let (Some(vault), Some(db)) = (&inner.vault, &inner.db) else {
        return Ok(None);
    };
    let (node_count, note_count) = crate::db::repo::node_repo::count_nodes(db)?;
    Ok(Some(VaultInfo {
        path: vault.root().to_string_lossy().to_string(),
        name: vault.name(),
        node_count,
        note_count,
        indexed_at: crate::fs::parser::now_ms(),
    }))
}

/// 重建索引：重新扫描整个笔记库。
///
/// 因为所有权威数据都在文件系统里，重建索引**不会丢任何笔记**——
/// 它只是把派生数据（树、搜索索引）重新算一遍。
#[tauri::command]
pub async fn reindex_vault(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ReindexReport> {
    let started = std::time::Instant::now();

    // 这里持有锁做扫描：扫描期间其它命令会排队。
    // 重建索引是用户显式触发的低频操作，这个取舍可以接受。
    let report = {
        let inner = state.lock();
        let vault = inner.vault()?;
        let db = inner.db()?;
        let opts = ScanOptions {
            write_back_ids: inner.settings.write_back_ids,
        };
        crate::fs::scanner::scan(vault, db, &opts)?
    };

    let _ = app.emit(TREE_CHANGED, TreeChanged::all());
    Ok(ReindexReport {
        scanned: report.scanned,
        added: report.added,
        updated: report.updated,
        removed: report.removed,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}
