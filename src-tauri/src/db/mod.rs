//! 数据库访问层。
//!
//! - `pool`：连接初始化、PRAGMA、设置项读写
//! - `schema`：建表 SQL
//! - `repo`：针对具体表的仓储函数

pub mod pool;
pub mod repo;
pub mod schema;
