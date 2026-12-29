//! NoteHub 后端库的入口。
//!
//! 【初学者先看这里】`main.rs` 只有三行，真正的活都在这里。
//! 为什么要有 `lib.rs`？
//! 因为 Rust 的集成测试（`tests/` 目录）只能访问 **库 crate**，
//! 访问不了二进制 crate。把业务代码放在 lib 里，测试才能直接调用它们。

use tauri::Manager;

pub mod asset_protocol;
pub mod commands;
pub mod db;
pub mod error;
pub mod events;
pub mod fs;
pub mod logging;
pub mod models;
pub mod services;
pub mod settings;
pub mod state;
pub mod text;

/// 启动应用。
pub fn run() {
    // 日志初始化。
    //
    // 【为什么不用 tracing_subscriber::fmt() 的默认写法】
    // 默认写法只输出到控制台，打包成 exe 之后用户根本看不到。
    // `logging::init()` 装的是一个"控制台 + 文件"双写的订阅者，
    // 文件那一头要等打开笔记库之后才接上（那时候才知道该写哪个库）。
    //
    // RUST_LOG=info cargo tauri dev 可以看到更详细的输出
    logging::init();

    tauri::Builder::default()
        // 原生目录选择对话框（前端用它挑笔记库）
        .plugin(tauri_plugin_dialog::init())
        // 注册全局状态：所有命令通过 State<AppState> 拿到它
        .manage(state::AppState::new())
        // 注册自定义协议 `nhasset://`：预览区靠它显示笔记库里的图片
        // （为什么不用 Tauri 内置的 asset 协议，见 asset_protocol.rs 的文件头注释）
        .register_uri_scheme_protocol(asset_protocol::SCHEME, move |_ctx, request| {
            asset_protocol::handle(&request)
        })
        // 注册所有前端可调用的命令
        .invoke_handler(commands::handler())
        .setup(|app| {
            tracing::info!("NoteHub 启动完成");

            // 应用数据目录（**只**放应用级设置文件 settings.json）。
            //
            // 【为什么这里才设置】
            //   AppState 是在 builder 链里创建的，那时候还没有 app handle，
            //   拿不到"应用数据目录"这个路径。setup 阶段才有。
            //
            //   设置在这里就读进来，是为了让**没打开任何库**的时候，
            //   设置面板也能显示正确的值。
            //
            //   注意：索引数据库和日志**不在这里**，它们在用户自己的笔记库里
            //   （`<库根>/.notehub/`），见 `fs::vault::Vault::index_db_path`。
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
