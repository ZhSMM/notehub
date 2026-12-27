---
id: 0193f2c2-7a4b-7e8d-9f01-2b3c4d5e6f71
title: Tauri 架构要点
tags: [技术, rust, tauri]
created: 2026-12-26T22:05:00+08:00
updated: 2026-12-26T22:05:00+08:00
---

# Tauri 架构要点

## 前后端怎么通信

Tauri 2 用 **IPC（进程间通信）**。前端调 `invoke('save_note', { uid, content })`，
Rust 侧有一个同名函数接收。参数序列化成 JSON，错误也能序列化回去。

```rust
#[tauri::command]
pub async fn save_note(
    app: AppHandle,
    state: State<'_, AppState>,
    uid: String,
    content: String,
) -> AppResult<NodeDto> {
    // 只做：校验 → 调 service → 包装错误
}
```

## 分层铁律

```text
commands/  →  services/  →  db/  ┐
                        └→  fs/   ┘
```

- **commands** 只做参数校验，不碰 SQL、不碰文件
- **services** 是业务规则唯一所在地
- **db / fs** 各自只做自己的原子操作

## 为什么文件是唯一数据源

因为 Markdown 文件是**用户自己的数据**。用户可以用任何工具读写它，
可以放进 Git，可以搬到别的机器。索引只是我们为了查询快而**算出来**的东西。

> 一条不变量：**凡是跨会话要保留的用户语义，必须落在文件系统里。**
> 违反它就等于把用户的数据锁死在应用里。
