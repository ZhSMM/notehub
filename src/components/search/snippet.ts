/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 搜索结果片段（snippet）的**安全解析**工具。
 *
 * 【为什么这个文件单独存在】
 *   后端用 SQLite 的 `snippet(note_fts, 1, '<mark>', '</mark>', '…', 16)` 生成片段，
 *   也就是说：命中部分被 `<mark>` 包住，其余部分是**用户笔记里的原始文本**，
 *   原始文本**没有做 HTML 转义**。
 *   如果直接 `dangerouslySetInnerHTML` 注入，用户笔记里写一句
 *   `<img src=x onerror=alert(1)>` 就会在预览里被执行——这是典型的 XSS。
 *
 * 【本文件采用的方案：React 元素数组，不碰 dangerouslySetInnerHTML】
 *   任务书允许两种做法：
 *     (a) 先把 `<` `>` `&` 转义，再把 `&lt;mark&gt;` 还原成真正的 `<mark>`；
 *     (b) 用 React 元素数组渲染。
 *   这里选 (b)，因为它**更简单也更安全**：
 *   React 在渲染文本节点时会自动做 HTML 转义，
 *   所以"先转义再还原"这一步根本不需要我们自己做，
 *   也就不会出现"忘了转义某一段"的漏洞。
 *
 *   具体做法：把 snippet 按 `<mark>` / `</mark>` 切成一段段，
 *   普通段用 <span> 渲染（文本自动转义），命中段用 <mark> 渲染。
 *
 * 【已知的边界情况】
 *   如果用户自己的笔记正文里就写了字面量 "<mark>"（比如在讲 HTML），
 *   片段里也会出现它，这时可能把后面的一段误判成"命中部分"。
 *   这只是**显示上**的高亮错位（多高亮了一段），**不是安全问题**——
 *   因为 React 会把这段文本原样转义后显示，绝不会当成 HTML 解析。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * search(query, limit) —— 返回的 SearchHitDto.snippet 就是这里要解析的字符串
 * ============================================================================
 */

/** 片段中的一段 */
export interface SnippetSegment {
  /** 这一段的文本（纯文本，不含任何标签） */
  text: string;
  /** 是不是命中（命中）部分 */
  highlighted: boolean;
}

/** 命中标记的开始标签 */
const MARK_OPEN = '<mark>';
/** 命中标记的结束标签 */
const MARK_CLOSE = '</mark>';

/**
 * 把后端返回的 snippet 切成若干段。
 *
 * @param snippet 后端返回的原始片段（可能含 `<mark>` 标记）
 * @returns 切分后的段落数组，可以直接交给 React 渲染
 */
export function parseSnippet(snippet: string): SnippetSegment[] {
  const segments: SnippetSegment[] = [];
  let rest = snippet;

  // 循环切分：每轮处理一个 <mark>…</mark> 区间
  for (;;) {
    const openIndex = rest.indexOf(MARK_OPEN);
    if (openIndex === -1) {
      // 后面没有命中标记了，剩下的都是普通文本
      if (rest.length > 0) {
        segments.push({ text: rest, highlighted: false });
      }
      break;
    }

    // 命中标记之前的普通文本
    if (openIndex > 0) {
      segments.push({ text: rest.slice(0, openIndex), highlighted: false });
    }

    const contentStart = openIndex + MARK_OPEN.length;
    const closeIndex = rest.indexOf(MARK_CLOSE, contentStart);
    if (closeIndex === -1) {
      // 只有开始标记没有结束标记（理论上不会发生，兜底处理）：
      // 把剩下的全部当成命中部分
      segments.push({ text: rest.slice(contentStart), highlighted: true });
      break;
    }

    segments.push({ text: rest.slice(contentStart, closeIndex), highlighted: true });
    rest = rest.slice(closeIndex + MARK_CLOSE.length);
  }

  return segments;
}
