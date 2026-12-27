// build.rs 是 Tauri 的构建脚本。
//
// 它做两件事：
// 1. 调用 tauri-build 根据 tauri.conf.json 生成 Windows 资源（图标、版本信息、清单）；
// 2. 在开发模式下打印一条"等待前端 dev server"的提示。
//
// 初学者常问：为什么 tauri.conf.json 里的图标必须存在？
// 因为 tauri-build 会把它嵌进 exe 的资源段，文件不存在时构建会直接失败。

fn main() {
    tauri_build::build()
}
