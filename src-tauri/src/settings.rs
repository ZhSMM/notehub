//! 应用设置：持久化到 `%APPDATA%/com.notehub.desktop/settings.json`。
//!
//! 【在架构中的位置】设置属于"应用级偏好"，既不属于某个笔记库，也不该写进用户的数据目录。
//! 所以它单独存在**系统应用数据目录**（`%APPDATA%/com.notehub.desktop/settings.json`）。
//!
//! 【为什么设置不跟索引库放在一起】
//!   索引库现在在用户自己的笔记库里（`<库根>/.notehub/index.db`），
//!   而设置是**应用级**的：换了一个笔记库，"回收站保留 30 天"还是 30 天。
//!   跟着库走的话，每个库会各有一份设置，语义就变了。
//!
//! 【为什么用 JSON 而不是塞进 SQLite】
//!   设置和索引的生命周期不同：
//!     · 索引是**派生数据**，删了能从笔记库重建；
//!     · 设置是**用户偏好**，删了就没了。
//!   混在一起的话，"重建索引"这个操作会误伤设置。
//!   另外一个现实原因：重建索引时数据库文件可能整个被删掉重建，
//!   设置放在独立的 JSON 里就绝对安全。
//!
//! 【文件坏了怎么办】
//!   读不出来就**回退到默认值**，绝不因为一个设置文件把应用卡死。
//!   这是"用户语义要保住"的反面：设置不是用户数据，丢了可以接受，
//!   但应用必须还能启动。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// 应用设置。
///
/// 用 `#[serde(default)]` 是为了兼容以后新增的字段：
/// 老版本的 settings.json 里没有新字段时，serde 会自动填默认值，
/// 而不是整个反序列化失败。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    /// 是否把 UUID 回写进用户文件。
    ///
    /// 默认开启——这是"重命名后引用不失效"的前提（见 DESIGN.md §D2）。
    pub write_back_ids: bool,

    /// 回收站保留天数。
    ///
    /// - `0` 表示**永不自动清理**（只能手动点「清空回收站」）；
    /// - `n > 0` 表示删除超过 n 天的条目会被自动清掉。
    ///
    /// 默认 30 天：足够让用户"误删了还能找回来"，
    /// 又不至于让回收站无限膨胀。
    pub trash_retention_days: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            write_back_ids: true,
            trash_retention_days: 30,
        }
    }
}

/// 设置文件在应用数据目录里的路径。
pub fn settings_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("settings.json")
}

/// 读取设置。
///
/// 读不出来（文件不存在 / 内容坏了）时返回默认值，绝不报错——
/// 设置文件不是关键数据，不能因为它把应用卡在启动阶段。
pub fn load(app_data_dir: &Path) -> AppSettings {
    let path = settings_path(app_data_dir);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return AppSettings::default();
    };
    match serde_json::from_str::<AppSettings>(&text) {
        Ok(settings) => settings,
        Err(e) => {
            tracing::warn!("设置文件读不出来（{}），改用默认值", e);
            AppSettings::default()
        }
    }
}

/// 保存设置（原子写）。
pub fn save(app_data_dir: &Path, settings: &AppSettings) -> AppResult<()> {
    std::fs::create_dir_all(app_data_dir).map_err(|e| {
        AppError::Io(format!(
            "创建应用数据目录失败（{}）：{e}",
            app_data_dir.display()
        ))
    })?;
    let path = settings_path(app_data_dir);
    let text = serde_json::to_string_pretty(settings)?;
    crate::fs::atomic::write_atomic(&path, &text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 默认设置是回写标识加30天保留期() {
        let settings = AppSettings::default();
        assert!(settings.write_back_ids);
        assert_eq!(settings.trash_retention_days, 30);
    }

    #[test]
    fn 设置能存能读() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::default();
        settings.trash_retention_days = 7;
        save(dir.path(), &settings).unwrap();

        let loaded = load(dir.path());
        assert_eq!(loaded.trash_retention_days, 7);
        assert!(loaded.write_back_ids);
    }

    #[test]
    fn 设置文件不存在时返回默认值() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.trash_retention_days, 30);
    }

    #[test]
    fn 设置文件坏了也不报错_回退默认值() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(settings_path(dir.path()), "这不是 JSON {{{").unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.trash_retention_days, 30);
    }

    #[test]
    fn 老版本设置缺少新字段时能补默认值() {
        let dir = tempfile::tempdir().unwrap();
        // 只写了老字段 writeBackIds，没有 trashRetentionDays
        std::fs::write(settings_path(dir.path()), r#"{"writeBackIds":false}"#).unwrap();
        let loaded = load(dir.path());
        assert!(!loaded.write_back_ids);
        // 新字段补默认值，而不是整个文件读不出来
        assert_eq!(loaded.trash_retention_days, 30);
    }
}
