//! 自定义 URI 协议 `nhasset://`：让预览区能显示笔记库里的图片。
//!
//! 【在架构中的位置】
//!   这是**后端 ↔ WebView** 之间的第二条通道（第一条是命令 `invoke`）。
//!   命令通道是"前端问后端要数据"，协议通道是"WebView 直接去取资源"。
//!
//! 【为什么需要它】
//!   预览区渲染出来的是 `<img src="assets/图 1.png">`。
//!   但预览区跑在 WebView 里，它**不认识**"笔记库里的相对路径"是什么意思：
//!   - `assets/图 1.png` 会被当成 `http://tauri.localhost/assets/图 1.png` 去请求，取不到；
//!   - `file:///C:/...` 也不行——Tauri 出于安全默认不允许页面随便读本地文件，
//!     而且 markdown-it 的 `validateLink` 还会直接挡掉 `file:` 协议。
//!
//!   所以我们注册一个自己的协议，把"库内相对路径"变成一个真正的 URL：
//!     `http://nhasset.localhost/工作/assets/图 1.png`
//!   WebView 看到这个 URL 会交给 Rust 处理，我们读文件再返回字节。
//!
//! 【为什么不用 Tauri 内置的 asset 协议】
//!   `tauri` 的 `protocol-asset` 特性需要额外拉一个 `http-range` crate，
//!   而本机的离线 cargo 缓存里没有它——一加依赖 `cargo build --offline` 就直接失败。
//!   自己写一个只需要几十行，而且**安全检查完全在我们手里**。
//!
//! 【安全边界在哪】
//!   全部在 Rust 这一侧：
//!   1. 路径只允许是**库内相对路径**（`Vault::resolve_existing` 会拒绝 `..`、绝对路径、
//!      以及符号链接逃逸）；
//!   2. 只允许**图片扩展名**（笔记的 `.md` 不会被这个协议读到）；
//!   3. 响应头带 `X-Content-Type-Options: nosniff` 和一条严格的 CSP，
//!      即使有人直接把这个 URL 打开当网页看，里面的 SVG 脚本也执行不了。

use std::sync::Mutex;

use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime};

use crate::fs::asset;
use crate::state::AppState;

/// 协议名。前端拼 URL 时用它。
pub const SCHEME: &str = "nhasset";

/// 库里**没打开笔记库**时的兜底路径。
///
/// 【为什么要缓存一份路径】
///   协议处理函数拿到的是 `AppHandle`，理论上能去读全局状态。
///   但协议是**同步**回调的，而全局状态里那把互斥锁在别的命令正在跑的时候会被占着——
///   在这里等锁有可能和别的命令形成死锁。
///   所以：打开库时把**库根绝对路径**缓存到这份 `Mutex` 里，
///   协议处理时只读它（读锁极短，不会互相等）。
static VAULT_ROOT: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

/// 打开 / 切换笔记库时调用，更新缓存的库根路径。
pub fn set_vault_root(root: Option<std::path::PathBuf>) {
    let mut guard = VAULT_ROOT.lock().unwrap_or_else(|e| e.into_inner());
    *guard = root;
}

/// 当前的库根路径（没开库时是 None）。
fn current_vault_root() -> Option<std::path::PathBuf> {
    VAULT_ROOT
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// 处理一次 `nhasset://` 请求。
///
/// 返回 HTTP 响应。出错时返回 404 / 403，**不把内部路径泄露给前端**。
pub fn handle(request: &tauri::http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    let uri = request.uri();

    // 1. 从 URL 里取出"库内相对路径"
    //    URL 形如 http://nhasset.localhost/工作/assets/图%201.png
    //    `path()` 返回的是**百分号编码**过的路径，这里要解码回原始字符。
    let raw_path = uri.path();
    let decoded = percent_decode(raw_path);
    let rel = decoded.trim_start_matches('/').to_string();

    if rel.is_empty() {
        return error_response(StatusCode::NOT_FOUND, "空的资源路径");
    }

    // 2. 拿到库根
    let Some(root) = current_vault_root() else {
        return error_response(StatusCode::NOT_FOUND, "还没有打开笔记库");
    };

    // 3. 只允许图片扩展名
    let ext = std::path::Path::new(&rel)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    if !asset::is_allowed_ext(ext) {
        return error_response(StatusCode::FORBIDDEN, "不是允许的资源类型");
    }

    // 4. 解析成绝对路径，并做越界检查
    //    【关键】`resolve_existing_under` 会：
    //    - 拒绝绝对路径和任何 `..`；
    //    - 对路径做 canonicalize，再确认它还在库根底下（挡符号链接逃逸）。
    let abs = match crate::fs::vault::resolve_existing_under(&root, &rel) {
        Ok(p) => p,
        Err(_) => return error_response(StatusCode::FORBIDDEN, "资源路径不合法"),
    };

    // 5. 读文件
    let bytes = match std::fs::read(&abs) {
        Ok(b) => b,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "找不到这个文件"),
    };

    // 6. 组装响应
    let mime = asset::mime_of_path(&abs);
    let builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        // 不让浏览器"猜"类型：即使有人把 .svg 改名为 .png 塞进来，
        // 也会按 Content-Type 处理，不会被当成脚本执行。
        .header("X-Content-Type-Options", "nosniff")
        // 严格 CSP：即使这个 URL 被直接打开当网页，SVG 里也不能跑脚本、不能联网。
        .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        )
        .header(header::CACHE_CONTROL, "no-cache");

    match builder.body(bytes) {
        Ok(resp) => resp,
        Err(_) => error_response(StatusCode::INTERNAL_SERVER_ERROR, "构造响应失败"),
    }
}

/// 构造一个错误响应。
fn error_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// 百分号解码。
///
/// 【为什么自己写而不用现成 crate】
///   `percent-encoding` 不在离线 cargo 缓存里，而这段逻辑只有十几行。
///   自己写还能精确控制行为：只解码 `%XX`，其它字符原样保留。
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex_val(bytes[i + 1]);
            let lo = hex_val(bytes[i + 2]);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 十六进制字符转数值。
fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// 应用启动后把库根路径同步进缓存。
pub fn 同步库根<R: Runtime>(app: &AppHandle<R>) {
    let root = app
        .state::<AppState>()
        .lock()
        .vault()
        .ok()
        .map(|v| v.root().to_path_buf());
    set_vault_root(root);
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 百分号解码能还原中文和空格() {
        assert_eq!(percent_decode("/%E5%9B%BE%201.png"), "/图 1.png");
        assert_eq!(percent_decode("/a%2Fb"), "/a/b");
    }

    #[test]
    fn 不是合法转义就原样保留() {
        assert_eq!(percent_decode("/100%"), "/100%");
        assert_eq!(percent_decode("/%zz"), "/%zz");
    }
}
