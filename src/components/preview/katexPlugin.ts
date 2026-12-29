/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * KaTeX 公式插件：把 `$...$`（行内）和 `$$...$$`（独立成块）渲染成公式。
 *
 * 【初学者先看这里】markdown-it 的"规则"是怎么回事？
 *   markdown-it 的解析分两层：
 *   1. **块级规则**（block rule）：先切分"段落 / 标题 / 代码块 / 引用"这些大块；
 *   2. **内联规则**（inline rule）：再在段落内部切分"文字 / 链接 / 强调"这些小块。
 *   我们要加的公式规则，两层各来一个：
 *   - `$$...$$` 独立成块 → **块级规则**；
 *   - `$...$` 夹在文字里 → **内联规则**。
 *
 * 【为什么自己写，不装现成的 markdown-it 插件】
 *   现成的插件（如 markdown-it-texmath）大多不支持"块级公式带 data-src-line"，
 *   而 `data-src-line` 是滚动同步的命根子——
 *   公式块少了它，滚动到公式那里就会定位错。
 *   自己写虽然多几十行，但行号能牢牢保住。
 *
 * 【公式里的 `$` 怎么才不会误伤普通文字】
 *   这是所有"用 `$` 表示公式"的编辑器都要面对的老问题：
 *   "花了 $100 和 $200" 里的 `$` 不能被当公式。
 *   我们用三条规则（和 GitHub 的做法一致）：
 *   1. 开头的 `$` 后面**不能是空格**（`$ x$` 不算公式）；
 *   2. 开头的 `$` 后面**不能是数字**（`$100` 是价钱，不是公式）；
 *   3. 结尾的 `$` 前面**不能是空格**（`x $` 不算公式结尾）。
 *
 * 【安全性】
 *   KaTeX 默认 `trust: false`，意味着 `\href`（可点击链接）、`\includegraphics`（插图片）
 *   这类能引入外部资源的命令**被禁用**——不需要额外配置就是安全的。
 *   `throwOnError: false` 让写错的公式显示成红色源码，而不是让整个预览区崩掉。
 * ============================================================================
 */

import { renderToString } from 'katex';
// 【为什么这么导类型】
//   `StateBlock` / `StateInline` 是 @types/markdown-it 里挂在 MarkdownIt 上的类型。
//   这个包用的是 `export =` 写法，配上 `allowSyntheticDefaultImports` 之后
//   `import MarkdownIt from 'markdown-it'` 只能拿到**类本身**，
//   访问不到它身上的命名空间成员。
//   所以这里改成具名导入，直接把需要的类型取出来。
import type MarkdownIt from 'markdown-it';
import type { StateBlock, StateInline } from 'markdown-it';

/** 公式 token 的类型名。 */
const BLOCK_TOKEN = 'math_block';
const INLINE_TOKEN = 'math_inline';

/**
 * 把一段 TeX 渲染成 HTML。
 *
 * @param tex         公式源码
 * @param displayMode true = 独立成块（居中显示），false = 行内
 */
function renderMath(tex: string, displayMode: boolean): string {
  try {
    return renderToString(tex, {
      displayMode,
      // 公式写错时显示红色源码，而不是抛异常
      throwOnError: false,
      // 默认值，等于同时输出 HTML 和 MathML（MathML 给读屏软件用）
      output: 'htmlAndMathml',
    });
  } catch {
    // 极少数内部错误兜底：把源码原样显示出来，至少不丢内容
    return `<code class="math-error">${tex.replace(/[<>&]/g, (c) =>
      c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;',
    )}</code>`;
  }
}

/**
 * 把 token 上的属性拼成 HTML 属性串。
 *
 * 【为什么要自己拼】
 *   和代码高亮的 fence 规则是同一个原因：
 *   markdown-it 的默认渲染器会把 token.attrs 拼上去，
 *   但我们**自己写渲染规则**的话就得自己拼——
 *   拼的时候**必须**把 `data-src-line` 也带上，
 *   否则公式块就丢了源码行号，滚动同步会静默错位。
 */
function renderAttrs(md: MarkdownIt, token: { attrs?: [string, string][] | null }): string {
  const attrs: string[] = [];
  for (const [name, value] of token.attrs ?? []) {
    attrs.push(`${md.utils.escapeHtml(name)}="${md.utils.escapeHtml(value)}"`);
  }
  return attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
}

/**
 * 内联公式规则：识别 `$...$`。
 *
 * @param state 解析状态
 * @param silent true = 只试探匹不匹配，不真的产生 token
 *                （markdown-it 会在"要不要在这一行开新段落"时用 silent 模式再问一遍）
 */
function mathInline(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  const src = state.src;

  // 必须是 '$'
  if (src.charCodeAt(start) !== 0x24) {
    return false;
  }

  const next = src.charCodeAt(start + 1);
  // 开头 `$` 后面不能是空格、换行
  if (next === 0x20 || next === 0x09 || next === 0x0a || Number.isNaN(next)) {
    return false;
  }
  // 开头 `$` 后面不能是数字（"花了 $100" 不是公式）
  if (next >= 0x30 && next <= 0x39) {
    return false;
  }

  // 找结尾的 '$'（不能跨行）
  let pos = start + 1;
  while (pos < state.posMax) {
    const code = src.charCodeAt(pos);
    if (code === 0x0a) {
      return false; // 行内公式不跨行
    }
    if (code === 0x24) {
      break;
    }
    pos += 1;
  }
  if (pos >= state.posMax) {
    return false; // 没有结尾
  }
  // 结尾 `$` 前面不能是空格
  const prev = src.charCodeAt(pos - 1);
  if (prev === 0x20 || prev === 0x09) {
    return false;
  }
  // 内容不能是空的
  if (pos === start + 1) {
    return false;
  }

  if (!silent) {
    const token = state.push(INLINE_TOKEN, 'math', 0);
    token.content = src.slice(start + 1, pos);
  }
  state.pos = pos + 1;
  return true;
}

/**
 * 块级公式规则：识别 `$$...$$`。
 *
 * 支持两种写法：
 * - 单行：`$$ x^2 + y^2 = z^2 $$`
 * - 多行：单独一行 `$$`，内容若干行，最后单独一行 `$$`
 */
function mathBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];

  // 缩进 4 格以上是"代码块"，不当作公式
  if (state.sCount[startLine] - state.blkIndent >= 4) {
    return false;
  }
  if (start + 2 > max) {
    return false;
  }
  // 必须是两个连续的 '$'
  if (state.src.charCodeAt(start) !== 0x24 || state.src.charCodeAt(start + 1) !== 0x24) {
    return false;
  }

  const firstLine = state.src.slice(start + 2, max).trim();
  let content: string;
  let lastLine: number;

  if (firstLine.endsWith('$$') && firstLine.length > 2) {
    // 单行写法：$$ x^2 $$
    content = firstLine.slice(0, -2);
    lastLine = startLine;
  } else if (firstLine === '') {
    // 多行写法：$$ / 内容... / $$
    const lines: string[] = [];
    let found = false;
    lastLine = startLine;
    for (let line = startLine + 1; line < endLine; line += 1) {
      const lineStart = state.bMarks[line] + state.tShift[line];
      const lineMax = state.eMarks[line];
      const text = state.src.slice(lineStart, lineMax);
      const idx = text.indexOf('$$');
      if (idx >= 0) {
        lines.push(text.slice(0, idx));
        lastLine = line;
        found = true;
        break;
      }
      lines.push(text);
    }
    if (!found) {
      return false; // 没有闭合的 $$，当普通段落处理
    }
    content = lines.join('\n');
  } else {
    return false;
  }

  if (silent) {
    return true;
  }

  const token = state.push(BLOCK_TOKEN, 'math', 0);
  token.block = true;
  token.content = content;
  // 【关键】记录源码行区间 —— 滚动同步靠它把公式块和编辑器里的行对上
  token.map = [startLine, lastLine + 1];
  state.line = lastLine + 1;
  return true;
}

/**
 * 安装公式插件。
 *
 * @param md markdown-it 实例
 */
export function katexPlugin(md: MarkdownIt): void {
  // 块级规则：放在 'fence' 前面。$$ 块要**优先于**代码块被识别，
  // 否则 ``` 这种围栏代码块里如果写了 $$ 会被误判。
  md.block.ruler.before('fence', BLOCK_TOKEN, mathBlock);

  // 内联规则：放在 'escape' 后面。
  // escape 规则负责处理 `\$`（转义的美元符号），
  // 它先跑，我们后跑，于是转义过的 `$` 不会变成公式。
  md.inline.ruler.after('escape', INLINE_TOKEN, mathInline);

  // 渲染规则
  md.renderer.rules[BLOCK_TOKEN] = (tokens, idx) => {
    const token = tokens[idx];
    const html = renderMath(token.content, true);
    // 把 data-src-line 一起带上（见 renderAttrs 的注释）
    return `<div class="math-block"${renderAttrs(md, token)}>${html}</div>\n`;
  };

  md.renderer.rules[INLINE_TOKEN] = (tokens, idx) => {
    const token = tokens[idx];
    return `<span class="math-inline">${renderMath(token.content, false)}</span>`;
  };
}
