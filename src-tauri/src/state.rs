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

use std::path::{Path, PathBuf};

use parking_lot::{Mutex, MutexGuard};
use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::fs::vault::Vault;
use crate::settings::AppSettings;

/// 内部状态。
pub struct AppStateInner {
    /// 当前打开的笔记库。没打开时是 None。
    pub vault: Option<Vault>,
    /// 当前库的索引数据库。
    pub db: Option<Connection>,
    /// 系统应用数据目录（**只**放应用级设置文件 `settings.json`）。
    ///
    /// 注意：索引数据库和日志**不在这里**——它们在用户自己的笔记库里
    /// （`<库根>/.notehub/`），见 `fs::vault::Vault::index_db_path`。
    /// 设置之所以留在这儿，是因为它是**应用级**的（不属于任何一个笔记库），
    /// 而索引和日志是**库级**的（每个库各一份）。
    ///
    /// 为什么是 Option：AppState 是在 Tauri 的 builder 链里创建的，
    /// 那时候还拿不到 app handle，得等 setup 阶段才知道这个路径。
    pub app_data_dir: Option<PathBuf>,
    /// 应用设置（已经从磁盘读进来了）。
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

    /// 取出应用数据目录。没初始化就报错。
    pub fn app_data_dir(&self) -> AppResult<&Path> {
        self.app_data_dir
            .as_deref()
            .ok_or_else(|| AppError::unknown("应用数据目录还没初始化"))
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
                app_data_dir: None,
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

    /// 设定应用数据目录，并把磁盘上的设置读进来。
    ///
    /// 【为什么在这里读设置】
    ///   设置是**全局**的，不属于任何一个笔记库——
    ///   所以打开库之前就该读进来，否则设置面板在没打开库的时候是空的。
    pub fn set_app_data_dir(&self, dir: PathBuf) {
        let settings = crate::settings::load(&dir);
        let mut inner = self.lock();
        inner.app_data_dir = Some(dir);
        inner.settings = settings;
    }

    /// 改设置并落盘。
    ///
    /// 【顺序：先落盘，再改内存】
    ///   万一写文件失败（比如磁盘满、目录没权限），
    ///   内存里的值保持原样 —— 界面显示的设置和磁盘上的设置始终一致。
    ///   这和 service 层"先改文件、成功了再改索引"是同一个原则。
    pub fn update_settings(&self, new_settings: AppSettings) -> AppResult<()> {
        let dir = {
            let inner = self.lock();
            inner.app_data_dir()?.to_path_buf()
        };
        // 先写磁盘（失败就直接返回，内存不动）
        crate::settings::save(&dir, &new_settings)?;
        // 写成功了再更新内存
        let mut inner = self.lock();
        inner.settings = new_settings;
        Ok(())
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
