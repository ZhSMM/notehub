/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * Mermaid 流程图支持：把 ```` ```mermaid ```` 代码块渲染成 SVG 图表。
 *
 * 【初学者先看这里】为什么图表是"异步"的？
 *   markdown-it 的渲染是**同步**的：给它一段文本，它一口气吐出一整段 HTML。
 *   但 mermaid 渲染图表要：
 *   1. 动态加载对应图表类型的代码（mermaid 把每种图表拆成独立包，按需加载）；
 *   2. 在浏览器里量文字、算布局；
 *   3. 生成 SVG。
 *   这些都是异步的，塞不进同步的渲染管线里。
 *
 *   所以分成两步：
 *   - **第一步（同步）**：markdown-it 遇到 ```mermaid 就输出一个"占位 div"，
 *     里面带上图表源码；
 *   - **第二步（异步）**：HTML 挂到页面上之后，再去找这些占位 div，
 *     一个一个渲染成 SVG。
 *
 * 【为什么源码要放进 data-mermaid 属性】
 *   占位 div 需要把"要画什么"带到第二步去。
 *   放在属性里最简单：浏览器解析 HTML 时会自动把 `&lt;` 还原成 `<`，
 *   源码原样保留；而正文里的尖括号**不会**被当成标签解析（因为属性值里的
 *   `<` 是合法的），所以不存在注入问题。
 *
 * 【安全性】
 *   - mermaid 的 `securityLevel: 'strict'`（默认值）会消毒图表里的 HTML 标签；
 *   - v13 起 mermaid 不再支持 `htmlLabels`，标签一律用 SVG 文字渲染，
 *     从根上杜绝了"图表里塞个 <script>"。
 * ============================================================================
 */

import type MarkdownIt from 'markdown-it';

/** 占位元素上的属性名：图表源码。 */
export const MERMAID_ATTR = 'data-mermaid';

/** 占位元素上的属性名：标记"已经渲染过了"。 */
const DONE_ATTR = 'data-mermaid-done';

/**
 * 判断一个代码块是不是 mermaid。
 *
 * @param lang 代码块的语言标记（fence 的 info 字符串）
 */
export function isMermaidLang(lang: string): boolean {
  return lang.trim().toLowerCase() === 'mermaid';
}

/**
 * 生成 mermaid 的占位 HTML。
 *
 * @param md     markdown-it 实例（用它来转义属性值）
 * @param token  fence token（源码在 token.content，行号在 token.attrs）
 */
export function renderMermaidPlaceholder(md: MarkdownIt, token: { content: string; attrs?: [string, string][] | null }): string {
  // 属性一个都不能丢——data-src-line 在里面，滚动同步全靠它
  const attrs: string[] = [];
  for (const [name, value] of token.attrs ?? []) {
    attrs.push(`${md.utils.escapeHtml(name)}="${md.utils.escapeHtml(value)}"`);
  }
  // 图表源码单独放一个属性（同样要转义）
  attrs.push(
    `${MERMAID_ATTR}="${md.utils.escapeHtml(token.content.trim())}"`,
  );
  return (
    `<div class="mermaid-block" ${attrs.join(' ')}>` +
    `<div class="mermaid-block__loading">图表渲染中…</div>` +
    `</div>\n`
  );
}

/** mermaid 模块的加载结果（只加载一次）。 */
let mermaidPromise: Promise<typeof import('mermaid')['default']> | null = null;

/**
 * 按系统主题挑 mermaid 的配色。
 *
 * 应用本身是跟随系统深浅色（`prefers-color-scheme`）的，
 * 图表也得跟上，否则深色模式下图表还是白底会很刺眼。
 */
function pickTheme(): 'default' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
  }
  return 'default';
}

/**
 * 加载 mermaid（只加载一次）。
 *
 * 【为什么要动态 import】
 *   mermaid 加上所有图表类型有好几 MB。静态 import 的话，
 *   即使用户的笔记里一张图都没有，启动时也要把这几 MB 全部解析一遍。
 *   动态 import 让它**用到才加载**。
 */
async function loadMermaid(): Promise<typeof import('mermaid')['default']> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => {
      const mermaid = mod.default;
      mermaid.initialize({
        // 不要在页面加载时自动跑（我们自己控制渲染时机）
        startOnLoad: false,
        // 严格模式：图表里的 HTML 标签会被消毒
        securityLevel: 'strict',
        theme: pickTheme(),
      });
      return mermaid;
    });
  }
  return mermaidPromise;
}

/** 渲染计数器：mermaid 要求每次渲染的 id 在文档里唯一。 */
let renderSeq = 0;

/** 渲染结果缓存：同一段源码不重复渲染（Mermaid 渲染挺慢的）。 */
const svgCache = new Map<string, string>();

/**
 * 把预览区里的 mermaid 占位块渲染成 SVG。
 *
 * @param root 预览区的根元素（`.markdown-body`）
 */
export async function renderMermaidBlocks(root: HTMLElement): Promise<void> {
  const blocks = Array.from(
    root.querySelectorAll<HTMLElement>(`[${MERMAID_ATTR}]:not([${DONE_ATTR}])`),
  );
  if (blocks.length === 0) {
    return;
  }

  let mermaid: typeof import('mermaid')['default'];
  try {
    mermaid = await loadMermaid();
  } catch (error) {
    markFailed(blocks, error);
    return;
  }

  for (const block of blocks) {
    const source = block.getAttribute(MERMAID_ATTR) ?? '';
    // 先打标记，避免渲染期间又跑一遍
    block.setAttribute(DONE_ATTR, '1');
    try {
      const cached = svgCache.get(source);
      if (cached !== undefined) {
        block.innerHTML = cached;
        block.classList.add('mermaid-block--rendered');
        continue;
      }
      renderSeq += 1;
      const result = await mermaid.render(`nh-mermaid-${renderSeq}`, source);
      const svg = result.svg;
      svgCache.set(source, svg);
      block.innerHTML = svg;
      block.classList.add('mermaid-block--rendered');
    } catch (error) {
      // 画错了就把源码显示出来，让用户能改
      block.innerHTML =
        `<div class="mermaid-block__error">图表渲染失败：${escapeText(String(error))}</div>` +
        `<pre class="mermaid-block__source">${escapeText(source)}</pre>`;
      block.classList.add('mermaid-block--failed');
    }
  }
}

/** mermaid 整个模块都加载失败时的兜底。 */
function markFailed(blocks: HTMLElement[], error: unknown): void {
  for (const block of blocks) {
    block.setAttribute(DONE_ATTR, '1');
    block.innerHTML = `<div class="mermaid-block__error">图表组件加载失败：${escapeText(String(error))}</div>`;
    block.classList.add('mermaid-block--failed');
  }
}

/** 转义文本里的 HTML 特殊字符。 */
function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
