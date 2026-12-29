//! 文件系统层：路径、front-matter 解析、原子写、扫描、文件监听。

pub mod asset;
pub mod atomic;
pub mod gitignore;
pub mod parser;
pub mod scanner;
pub mod vault;
pub mod watcher;
