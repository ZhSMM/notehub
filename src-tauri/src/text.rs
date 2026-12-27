//! 中文分词处理：让 SQLite FTS5 能正确检索中文。
//!
//! 【这是整个项目最容易翻车的地方】
//! SQLite FTS5 默认分词器 `unicode61` 把**连续的汉字当成一个 token**。
//! 于是 "笔记软件" 在索引里是 1 个 token，用 "笔记" 去搜永远匹配不上——
//! 中文全文检索会直接形同虚设。
//!
//! 【解法：索引与查询两侧做同样的"展开"】
//! 索引时把 "笔记软件" 展开成：
//! ```text
//! 笔 记 软 件 笔记 记软 软件
//! ```
//! 即 **单字 + 相邻双字（bigram）**。查询时 "笔记" 也展开成 "笔 记"，
//! 并且用**短语查询**（FTS5 里用引号包起来），要求 "笔" 和 "记" 在索引里
//! **连续出现**，这样才不会把 "书笔记" 误判为命中。
//!
//! 【为什么不自己写 FTS5 分词器】
//! rusqlite 提供了 `create_tokenizer` API，能写得更精细，
//! 但要写 C 风格回调、受 feature 开关约束，还要处理索引兼容性。
//! 应用层展开是纯 Rust、零额外依赖、索引可随时重建，MVP 阶段性价比最高。
//!
//! 【代价】索引体积变大（中文部分大约 3 倍），查询串变长。
//! 对万级笔记的本地应用完全可以接受。

/// 判断一个字符是否属于 CJK 字符范围。
///
/// 包含中日韩的表意文字、假名、谚文。
/// 注意：中文标点（，。！？）**不在**这些区间里，
/// 它们会被当成天然的分隔符，正好符合预期。
fn is_cjk(c: char) -> bool {
    let u = c as u32;
    (0x4E00..=0x9FFF).contains(&u)      // CJK 统一表意文字
        || (0x3400..=0x4DBF).contains(&u) // 扩展 A
        || (0x3040..=0x30FF).contains(&u) // 日文假名
        || (0xAC00..=0xD7AF).contains(&u) // 韩文谚文
        || (0xF900..=0xFAFF).contains(&u) // 兼容表意文字
}

/// 把一段连续的 CJK 文本展开成"单字 + 相邻双字"的形式。
fn expand_run(run: &[char], out: &mut String) {
    if run.is_empty() {
        return;
    }
    // 单字
    for (i, c) in run.iter().enumerate() {
        if i > 0 {
            out.push(' ');
        }
        out.push(*c);
    }
    // 相邻双字
    for w in run.windows(2) {
        out.push(' ');
        out.push(w[0]);
        out.push(w[1]);
    }
}

/// 对整段文本做 CJK 展开。**索引侧**使用这个规则。
///
/// 拉丁文、标点、空白原样保留（unicode61 会正确处理它们）。
pub fn expand_cjk(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    let mut run: Vec<char> = Vec::new();
    for c in input.chars() {
        if is_cjk(c) {
            run.push(c);
        } else {
            expand_run(&run, &mut out);
            run.clear();
            out.push(c);
        }
    }
    expand_run(&run, &mut out);
    out
}

/// 把字符串切成「CJK 连续段」和「非 CJK 段」交替的片段。
///
/// 为什么要分段：索引侧和查询侧用的是**不同的规则**（见下面两段的说明），
/// 所以必须先把 CJK 和非 CJK 分开处理。
fn split_runs(text: &str) -> Vec<(bool, String)> {
    let mut result: Vec<(bool, String)> = Vec::new();
    let mut cur = String::new();
    let mut cur_is_cjk: Option<bool> = None;

    for c in text.chars() {
        let is_cjk_char = is_cjk(c);
        match cur_is_cjk {
            Some(prev) if prev == is_cjk_char => cur.push(c),
            Some(prev) => {
                result.push((prev, std::mem::take(&mut cur)));
                cur.push(c);
                cur_is_cjk = Some(is_cjk_char);
            }
            None => {
                cur.push(c);
                cur_is_cjk = Some(is_cjk_char);
            }
        }
    }
    if let Some(prev) = cur_is_cjk {
        result.push((prev, cur));
    }
    result
}

/// 为一段 CJK 文本构造查询用的短语。
///
/// 【关键：查询侧和索引侧规则不同】
/// - **索引侧**存的是「单字 + 相邻双字」，例如 "笔记软件" 存成
///   `笔 记 软 件 笔记 记软 软件`；
/// - **查询侧**要用**双字序列**做短语，即 `"笔记 记软 软件"`。
///
/// 为什么不能用"单字+双字"整体做短语？假设文档里是"笔记本"，
/// 索引流是 `笔 记 本 笔记 记本`，
/// 用 `"笔 记 笔记"` 去匹配要求这三个 token 连续出现，
/// 而实际流里 "笔记" 前面隔着 "本" —— **匹配不上，漏召回**。
///
/// 而只用双字序列 `"笔记"` 去匹配，索引流里正好有 `笔记` 这个 token，
/// 命中；而文档里只有"笔记本"没有"笔记"时索引里根本没有 `笔记` 这个双字，
/// 也不会误命中。
///
/// 单个汉字（长度 1）没有双字，退回用单字 token。
fn cjk_phrase(chars: &[char]) -> String {
    if chars.len() == 1 {
        return chars[0].to_string();
    }
    chars
        .windows(2)
        .map(|w| format!("{}{}", w[0], w[1]))
        .collect::<Vec<_>>()
        .join(" ")
}

/// 把用户输入的搜索词转成 FTS5 的 MATCH 查询串。
///
/// 处理步骤：
/// 1. 按空白切成若干"词"；
/// 2. 每个词里再按 CJK / 非 CJK 分段；
/// 3. CJK 段用双字短语（见 `cjk_phrase`），非 CJK 段用前缀匹配；
/// 4. 多个片段之间用 AND 连接。
///
/// FTS5 的查询语法里 `*` 是通配符、`"` 是短语、`:` 是列限定符，
/// 这些都是**语法字符**。用户输入如果原样拼进去，轻则查询报错，
/// 重则变成意料之外的全表匹配。所以必须转义。
fn escape_fts_token(token: &str) -> String {
    let escaped = token.replace('"', "\"\"");
    format!("\"{escaped}\"")
}

/// 构建 FTS5 MATCH 查询串。
///
/// 空查询返回 `None`（调用方应该直接返回空结果，不要查全表）。
pub fn build_match_query(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut parts: Vec<String> = Vec::new();
    for raw_word in trimmed.split_whitespace() {
        // 先剥掉 FTS 语法字符，避免用户输入拼出非法语法或意外的全表匹配
        let word: String = raw_word
            .chars()
            .filter(|c| {
                !matches!(
                    c,
                    '"' | '*' | '^' | ':' | '-' | '(' | ')' | '{' | '}' | '[' | ']' | '+'
                )
            })
            .collect();
        if word.is_empty() {
            continue;
        }

        for (is_cjk_run, seg) in split_runs(&word) {
            if is_cjk_run {
                let chars: Vec<char> = seg.chars().collect();
                parts.push(escape_fts_token(&cjk_phrase(&chars)));
            } else {
                // 拉丁文用前缀匹配：搜 "rus" 也能命中 "Rust"
                parts.push(format!("{}*", escape_fts_token(&seg)));
            }
        }
    }

    if parts.is_empty() {
        return None;
    }
    Some(parts.join(" AND "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 展开中文为单字与双字() {
        assert_eq!(expand_cjk("笔记软件"), "笔 记 软 件 笔记 记软 软件");
        assert_eq!(expand_cjk("笔记"), "笔 记 笔记");
    }

    #[test]
    fn 拉丁文原样保留中文仍展开() {
        // "教程" 是中文，照样要展开；只有拉丁字母原样保留
        assert_eq!(expand_cjk("Rust 教程"), "Rust 教 程 教程");
        assert_eq!(expand_cjk("hello"), "hello");
    }

    #[test]
    fn 查询用双字短语而不是单字加双字() {
        // 查询侧只用双字序列，这样"笔记本"能被"笔记"搜到
        let q = build_match_query("笔记 搜索").unwrap();
        assert_eq!(q, "\"笔记\" AND \"搜索\"");

        let q2 = build_match_query("笔记软件").unwrap();
        assert_eq!(q2, "\"笔记 记软 软件\"");
    }

    #[test]
    fn 单个汉字退回单字token() {
        assert_eq!(build_match_query("笔").unwrap(), "\"笔\"");
    }

    #[test]
    fn 拉丁文用前缀匹配() {
        assert_eq!(build_match_query("rust").unwrap(), "\"rust\"*");
    }

    #[test]
    fn 转义fts语法字符() {
        // 用户输入里的引号会被剥掉，不会破坏查询语法
        assert_eq!(build_match_query("a\"b").unwrap(), "\"ab\"*");
        // 星号被当作普通字符剥离，不会变成通配符
        assert_eq!(build_match_query("rust*").unwrap(), "\"rust\"*");
        // 冒号是 FTS5 的列限定符，也必须被剥掉
        assert_eq!(build_match_query("title:rust").unwrap(), "\"titlerust\"*");
    }

    #[test]
    fn 空查询返回空() {
        assert!(build_match_query("").is_none());
        assert!(build_match_query("   ").is_none());
        assert!(build_match_query("***").is_none());
    }
}
