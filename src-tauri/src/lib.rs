//! NoteHub 后端库的入口。
//!
//! 【初学者先看这里】`main.rs` 只有三行，真正的活都在这里。
//! 为什么要有 `lib.rs`？
//! 因为 Rust 的集成测试（`tests/` 目录）只能访问 **库 crate**，
//! 访问不了二进制 crate。把业务代码放在 lib 里，测试才能直接调用它们。

use tauri::Manager;

pub mod commands;
pub mod db;
pub mod error;
pub mod events;
pub mod fs;
pub mod models;
pub mod services;
pub mod settings;
pub mod state;
pub mod text;

/// 启动应用。
pub fn run() {
    // 日志初始化。RUST_LOG=info cargo tauri dev 可以看到更详细的输出
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("RUST_LOG")
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    tauri::Builder::default()
        // 原生目录选择对话框（前端用它挑笔记库）
        .plugin(tauri_plugin_dialog::init())
        // 注册全局状态：所有命令通过 State<AppState> 拿到它
        .manage(state::AppState::new())
        // 注册所有前端可调用的命令
        .invoke_handler(commands::handler())
        .setup(|app| {
            tracing::info!("NoteHub 启动完成");

            // 应用数据目录（索引数据库和设置文件都放这儿）。
            //
            // 【为什么在这里才设置】
            //   AppState 是在 builder 链里创建的，那时候还没有 app handle，
            //   拿不到"应用数据目录"这个路径。setup 阶段才有。
            //
            //   设置在这里就读进来，是为了让**没打开任何库**的时候，
            //   设置面板也能显示正确的值。
            if let Ok(dir) = app.path().app_data_dir() {
                let state = app.state::<state::AppState>();
                state.set_app_data_dir(dir);
            }

            // 支持 `notehub.exe <笔记库路径>` 直接打开某个库。
            // 好处有两个：
            // 1. 给习惯命令行的人一个快捷入口；
            // 2. 自动化测试时可以指定一个确定的库，不用去点原生对话框。
            if let Some(path) = std::env::args().nth(1) {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let state = handle.state::<state::AppState>();
                    match commands::vault::open_vault_impl(&handle, &state, &path).await {
                        Ok(info) => tracing::info!("已从命令行打开笔记库：{}", info.name),
                        Err(e) => tracing::error!("命令行打开笔记库失败：{e}"),
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动 NoteHub 失败");
}
