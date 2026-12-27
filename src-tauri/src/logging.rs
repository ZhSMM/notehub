//! 日志：同时写到**控制台**和**笔记库里的日志文件**。
//!
//! 【在架构中的位置】
//! 这是应用最底层的设施——`tracing` 的全局订阅者在这里安装一次，
//! 全项目所有 `tracing::info!` / `warn!` / `error!` 都通过它输出。
//!
//! 【为什么日志要落盘】
//! 桌面应用的 stdout 没人看得见（打包成 exe 后更是直接消失）。
//! 用户报"我的笔记不见了"的时候，最有价值的信息在日志里。
//! 而日志放在**笔记库自己的** `.notehub/notehub.log`，
//! 和索引库挨着——出问题时用户只需要看一个目录。
//!
//! 【为什么自己实现，不引 `tracing-appender`】
//! `tracing-appender` 是官方 crate，但它不在本机的离线依赖缓存里，
//! 加进来会让 `cargo test --offline` 直接失败。
//! 而我们要的只是"多写一个文件"，自己实现只要几十行，还不用加依赖。
//!
//! 【开库之前日志去哪】
//! 启动时还不知道用户要打开哪个库，所以日志先只写控制台；
//! 等 `attach_to_vault()` 被调用（开库成功后），才开始往文件里写。

use std::fs::{File, OpenOptions};
use std::io;
use std::path::Path;
use std::sync::{Arc, OnceLock};

use parking_lot::Mutex;
use tracing_subscriber::fmt::writer::MakeWriter;

use crate::error::AppResult;
use crate::fs::vault::Vault;

/// 日志文件超过这个大小时，滚动一次（把旧的改名成 `.1`，只留一份历史）。
const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

/// 全局的日志文件槽位。
///
/// 【为什么用 `OnceLock` 而不是普通 `static mut`】
/// `OnceLock` 是标准库提供的线程安全的"只初始化一次"容器，
/// 不用 `unsafe` 就能拿到一个全局可变的 `Arc`。
static SINK: OnceLock<Arc<Mutex<Option<File>>>> = OnceLock::new();

/// 同时写控制台和日志文件的 writer。
///
/// 【它是怎么工作的】
/// `tracing-subscriber` 每写一条日志就问 writer 要一个 `io::Write`。
/// 我们返回自己，每次 `write()` 时：
/// 1. 先写 stderr（控制台照常有输出，开发者调试时看得见）；
/// 2. 再写文件（如果已经打开了库）。
///
/// 文件句柄用 `Arc<Mutex<Option<File>>>` 包着，因为
/// "打开库"这个动作发生在运行期，而 writer 是启动时就装好的——
/// 靠这个共享槽位，writer 每次写的时候才去看"现在有没有文件可写"。
///
/// 【⚠️ 铁律：绝不要在持有这把锁的时候调用 `tracing::` 宏】
///   `write()` 内部要拿这把锁才能取到文件句柄。
///   如果调用方攥着锁又打日志 → 同线程重入同一把互斥锁 → **死锁**，
///   而且 parking_lot 的 Mutex 不可重入，进程会整个卡住（不是报错，是不动）。
///   正确写法：设置好句柄后**立刻 `drop(guard)`**，再打日志。
#[derive(Clone)]
struct TeeWriter {
    sink: Arc<Mutex<Option<File>>>,
}

impl io::Write for TeeWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        // 控制台
        let _ = io::stderr().write_all(buf);

        // 文件
        // 注意：这里拿到锁之后**不能**再去打 tracing 日志（会重入这把锁）
        let mut guard = self.sink.lock();
        if let Some(file) = guard.as_mut() {
            if let Err(e) = file.write_all(buf) {
                // 写日志失败**绝不能**让应用崩掉——日志是辅助功能
                let _ = io::stderr().write_all(format!("[日志写入失败：{e}]").as_bytes());
            }
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        io::stderr().flush()?;
        let mut guard = self.sink.lock();
        if let Some(file) = guard.as_mut() {
            let _ = file.flush();
        }
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for TeeWriter {
    type Writer = Self;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// 安装全局日志订阅者。**整个进程只能调一次**。
///
/// 【为什么关掉 ANSI 颜色】
/// `tracing-subscriber` 默认会给控制台输出加 ANSI 转义序列（彩色）。
/// 但我们是"控制台 + 文件"双写的，同一份字节流没法一份带色一份不带——
/// 带色的转义序列写进日志文件会变成一堆乱码。所以统一**不带颜色**。
pub fn init() {
    let sink: Arc<Mutex<Option<File>>> = Arc::new(Mutex::new(None));
    // set 失败说明已经初始化过了，忽略即可
    let _ = SINK.set(sink.clone());

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("RUST_LOG")
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_ansi(false)
        .with_writer(TeeWriter { sink })
        // try_init 而不是 init：测试里可能重复调用，init 第二次会 panic
        .try_init()
        .ok();
}

/// 开始把日志写进这个笔记库的日志文件。
///
/// 在**开库成功后**调用。第一次调用会打开（或新建）`<库根>/.notehub/notehub.log`，
/// 之后每次调用会换到新的文件（用户切换了库）。
pub fn attach_to_vault(vault: &Vault) -> AppResult<()> {
    let path = vault.log_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    rotate_if_too_big(&path)?;

    // append = true：追加而不是覆盖，历史日志要留住
    let file = OpenOptions::new().create(true).append(true).open(&path)?;

    if let Some(sink) = SINK.get() {
        let mut guard = sink.lock();
        *guard = Some(file);
        // 【必须在这里显式释放锁】
        //   下面的 `tracing::info!` 会走 TeeWriter，而 TeeWriter::write
        //   里要拿**同一把锁**去取文件句柄。
        //   如果锁还攥着，就形成"同线程重入同一把互斥锁"——**直接死锁**，
        //   而且 parking_lot 的 Mutex 不可重入，表现为进程整个卡住。
        //
        //   这不是理论上的担心：写这个功能时，一行放在锁内的诊断日志
        //   就真的把应用卡死了（stderr 只多打了一行，之后再无输出）。
        drop(guard);
    }

    // 写一行分隔符，方便在日志里分辨"哪一段是这次启动的"
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    tracing::info!("===== NoteHub 启动 {stamp} =====");
    Ok(())
}

/// 日志文件太大了就滚动一次（只保留一份历史）。
///
/// 【为什么不做成按天滚动】
/// 按天滚动要引入日期计算和文件名管理，而本地笔记软件一天也写不了几兆日志。
/// "超过 5 MB 就把旧的改名成 `.1`" 已经足够防止文件无限膨胀。
fn rotate_if_too_big(path: &Path) -> AppResult<()> {
    let too_big = std::fs::metadata(path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false);
    if !too_big {
        return Ok(());
    }
    let backup = path.with_extension("log.1");
    // 旧备份直接覆盖（Windows 上 rename 不能覆盖已存在文件，先删）
    let _ = std::fs::remove_file(&backup);
    let _ = std::fs::rename(path, &backup);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    // 测试模块里要用 `write_all`，得把 Write trait 引进来
    // （父模块的 `impl io::Write for TeeWriter` 块里的 trait 导入不作用于这里）
    use std::io::Write;

    #[test]
    fn 日志文件能写进去() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();

        // attach_to_vault 依赖全局 SINK，测试里 SINK 可能没初始化，
        // 所以这里只验证"文件被创建了、并且能追加内容"
        let path = vault.log_file_path();
        let mut file = OpenOptions::new().create(true).append(true).open(&path).unwrap();
        file.write_all(b"hello").unwrap();
        drop(file);

        let content = std::fs::read_to_string(&path).unwrap();
        assert_eq!(content, "hello");
    }

    #[test]
    fn 日志路径在notehub隐藏目录下() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let path = vault.log_file_path();
        assert!(path.ends_with(".notehub/notehub.log") || path.ends_with(".notehub\\notehub.log"));
    }
}
