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
 *   `id:`、`tags:` 这些是给程序看的元数据，不该出现在用户面前。
 *
 * 【现在的分工（0.3.1 起）】
 *   - **编辑器**：只显示正文，front-matter 看不见也碰不到；
 *   - **预览**：只渲染正文；
 *   - **属性行**：标题和标签通过界面上的输入框改（不���手写 YAML）；
 *   - **后端**：负责 front-matter 的解析与合并，用户的自定义字段原样保留。
 *
 *   所以前端只需要"剥离"这一件事，剩下的交给后端。
 *   （早先编辑器是显示 front-matter 的——用户能直接改，但也很容易手滑删掉
 *   `---`，保存时整个元数据块被重建，用户自己写的字段全丢。）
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

/**
 * 把 front-matter 原文和正文拼回一个**完整的文件内容**。
 *
 * 【什么时候用】
 *   "另存为"：用户要把当前这篇笔记存成一个新文件。
 *   新文件应该带上同样的元数据（id / title / tags），
 *   否则那个新文件被 NoteHub 打开时会变成"另一篇笔记"（id 会被重新分配）。
 *
 * 【为什么用原文而不是重新序列化】
 *   原文照抄能保证用户自己写的字段、字段顺序、注释一个都不变。
 *
 * @param frontMatter front-matter 原文（含首尾 `---`）；没有则为 null
 * @param body 正文
 * @returns 完整文件内容
 */
export function joinFrontMatter(frontMatter: string | null, body: string): string {
  if (!frontMatter) {
    return body;
  }
  return `${frontMatter}\n\n${body}`;
}
