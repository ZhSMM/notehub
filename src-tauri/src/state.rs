//! 全局应用状态。
//!
//! 【在架构中的位置】Tauri 的 `manage` 机制在这里注册。
//! 所有命令通过 `State<'_, AppState>` 拿到它。
//!
//! 【初学者先看这里】为什么要用互斥锁？
//! Tauri 的命令是**并发**执行的——用户快速点两下可能同时触发两个命令。
//! 如果它们同时写数据库或同时改文件，就会打架。
//! `Mutex`（互斥锁）保证同一时刻只有一个命令能进入临界区。
//!
//! 【为什么用 parking_lot 而不是 std::sync::Mutex】
//! 标准库的 Mutex 在线程 panic 时会被"毒化"（poisoned），之后每次加锁都要
//! 处理 `PoisonError`。parking_lot 没有这个概念，代码更干净。

use parking_lot::{Mutex, MutexGuard};
use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::fs::vault::Vault;

/// 应用设置。
#[derive(Debug, Clone)]
pub struct AppSettings {
    /// 是否把 UUID 回写进用户文件。
    ///
    /// 默认开启——这是"重命名后引用不失效"的前提（见 DESIGN.md §D2）。
    /// 关掉的话，外部新建的文件只能用路径标识。
    pub write_back_ids: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            write_back_ids: true,
        }
    }
}

/// 内部状态。
pub struct AppStateInner {
    /// 当前打开的笔记库。没打开时是 None。
    pub vault: Option<Vault>,
    /// 当前库的索引数据库。
    pub db: Option<Connection>,
    /// 应用设置。
    pub settings: AppSettings,
}

impl AppStateInner {
    /// 取出当前库。没打开就报错。
    pub fn vault(&self) -> AppResult<&Vault> {
        self.vault
            .as_ref()
            .ok_or_else(|| AppError::VaultNotOpen("请先打开一个笔记库".into()))
    }

    /// 取出当前索引数据库。
    pub fn db(&self) -> AppResult<&Connection> {
        self.db
            .as_ref()
            .ok_or_else(|| AppError::VaultNotOpen("请先打开一个笔记库".into()))
    }
}

/// 全局状态句柄。
pub struct AppState {
    inner: Mutex<AppStateInner>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(AppStateInner {
                vault: None,
                db: None,
                settings: AppSettings::default(),
            }),
        }
    }

    /// 拿到状态锁。
    ///
    /// 【注意】调用方**不要**在持有这个 guard 的时候做耗时操作
    /// （比如扫描几万个文件），否则其它命令会全部排队等待。
    /// 耗时操作应该先把需要的数据 clone 出来，释放锁后再做。
    pub fn lock(&self) -> MutexGuard<'_, AppStateInner> {
        self.inner.lock()
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
