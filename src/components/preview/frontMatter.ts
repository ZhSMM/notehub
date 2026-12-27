/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * front-matter（文件开头的 YAML 元数据块）的解析工具。
 *
 * 为什么要在前端剥离它？
 *   笔记文件长这样：
 *   ```
 *   ---
 *   id: 0193f2c1-...
 *   title: Tauri 学习笔记
 *   tags: [rust, tauri]
 *   ---
 *
 *   # 正文从这里开始
 *   ```
 *   预览区要显示的是给人看的内容，而 `id:`、`tags:` 这些是给程序看的元数据。
 *   如果不剥离，正文里会多出一段 YAML，页面顶部还会出现一条横线，很难看。
 *
 *   但**编辑器必须显示原文**（含 front-matter）——那是用户的真实数据，
 *   用户可能想手动改标签，前端不该偷偷藏起来。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * 本文件处理三种边界情况：
 *   1. 正常：有 front-matter 且已闭合 → 剥掉；
 *   2. 没有 front-matter（普通 md 文件）→ 原样返回；
 *   3. front-matter **没有闭合**（用户写到一半）→ 原样返回，
 *      绝不能把整篇正文吃掉，否则用户会以为内容丢了。
 * ============================================================================
 */

/** 解析结果 */
export interface FrontMatterResult {
  /** 正文部分（不含 front-matter） */
  body: string;
  /** front-matter 原文（含首尾的 --- 分隔符）；没有则为 null */
  frontMatter: string | null;
}

/** UTF-8 BOM：某些 Windows 编辑器会在文件开头写这个字符 */
const BOM = '\uFEFF';

/**
 * 解析（并剥离）front-matter。
 *
 * @param text 文件完整原文
 * @returns 解析结果
 */
export function parseFrontMatter(text: string): FrontMatterResult {
  // 先去掉 BOM，否则第一行就不是 '---' 了，front-matter 会被漏判
  const source = text.startsWith(BOM) ? text.slice(BOM.length) : text;

  // 按行切开（同时兼容 \n 和 \r\n 两种换行符）
  const lines = source.split(/\r?\n/);

  // 第一行必须是 '---' 才算 front-matter 的开始
  const firstLine = lines[0]?.trim() ?? '';
  if (firstLine !== '---') {
    return { body: source, frontMatter: null };
  }

  // 往后找闭合的那一行 '---'（YAML 也允许用 '...' 结束）
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line === '---' || line === '...') {
      const frontMatter = lines.slice(0, index + 1).join('\n');
      // 正文 = 闭合行之后的所有内容
      const body = lines.slice(index + 1).join('\n');
      // 去掉正文开头多余的空行（正常文件是 '---\n\n正文'，中间有一个空行）
      return { frontMatter, body: body.replace(/^\n+/, '') };
    }
  }

  // 走到这里说明 front-matter 没有闭合 —— 当作普通文本处理，一个字都不删
  return { body: source, frontMatter: null };
}

/**
 * 剥掉 front-matter，只返回正文。
 *
 * @param text 文件完整原文
 * @returns 正文（没有 front-matter 时返回原文本）
 */
export function stripFrontMatter(text: string): string {
  return parseFrontMatter(text).body;
}
