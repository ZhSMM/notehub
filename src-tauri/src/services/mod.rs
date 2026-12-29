//! 业务服务层：业务规则的唯一所在地。
//!
//! 【分层铁律】
//! - command 层：只做入参校验和错误包装，**不含业务判断**；
//! - service 层：编排"改文件 + 改索引 + 广播事件"的完整流程；
//! - repo / fs 层：各自领域的原子操作。
//!
//! 为什么 service 不直接用 Tauri 的 State？
//! 因为这样 service 可以被单元测试直接调用——不需要启动窗口、不需要 WebView。

pub mod asset_service;
pub mod backup_service;
pub mod note_service;
pub mod search_service;
pub mod tree_service;
pub mod wikilink_service;
