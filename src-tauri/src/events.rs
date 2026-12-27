//! 后端 → 前端的事件定义。
//!
//! 【为什么需要事件】前端调完命令后，服务端的数据可能已经变了
//! （比如文件监听发现你在 VSCode 里改了别的笔记）。
//! 命令的返回值只能告诉"发起这次调用的人"，事件才能通知"其它正在看这块界面的人"。
//!
//! 【当前有两个事件】
//! - `tree-changed`：目录树发生了变化。前端收到后重新拉取受影响的部分。
//! - `vault-opened`：打开（或切换到）了一个笔记库。
//!   这个事件是为了修一个竞态：应用可以用命令行参数启动并直接打开某个库，
//!   这时后端是**异步**开的库，而前端的启动流程是"查一次当前库"——
//!   如果查询发生在库打开之前，前端就会拿到 null，误以为"没有库"，
//!   于是停在欢迎页，再也没人告诉它"库其实开了"。

use serde::Serialize;

/// 目录树变化事件名。前端用 `listen('tree-changed', ...)` 订阅。
pub const TREE_CHANGED: &str = "tree-changed";

/// 笔记库打开事件名。前端用 `listen('vault-opened', ...)` 订阅。
///
/// 载荷是 `crate::models::dto::VaultInfo`（库路径、名称、节点数、笔记数、索引时间）。
pub const VAULT_OPENED: &str = "vault-opened";

/// `tree-changed` 的载荷。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeChanged {
    /// 发生变化的节点 uid。空数组表示"整体都变了，请全部刷新"。
    pub uids: Vec<String>,
}

impl TreeChanged {
    /// 整棵树都变了。
    pub fn all() -> Self {
        Self { uids: Vec::new() }
    }

    /// 只有这几个节点变了。
    pub fn of(uids: Vec<String>) -> Self {
        Self { uids }
    }
}
