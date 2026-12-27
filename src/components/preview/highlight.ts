/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 代码高亮：把 Markdown 代码块里的内容按语言着色。
 *
 * 【为什么用 highlight.js 而不是 Shiki】
 *   DESIGN.md §15 的 Q6 把这件事列成了待决问题，两个候选：
 *     - Shiki：语法最准（和 VS Code 同一套 TextMate 语法），但是 **WASM**，
 *       要异步加载、体积大（几百 KB 起），离线场景还得自己缓存 wasm。
 *     - highlight.js：纯 JS，**同步**调用，核心库 ~30KB，加常用语言也就百来 KB。
 *   本地优先的应用要照顾"没有网络"和"打开要快"这两件事，
 *   所以选 highlight.js——它不追求 100% 还原 VS Code，但足够好看、足够快、足够小。
 *
 * 【为什么只注册一部分语言】
 *   highlight.js 全量有 190 多种语言，打进包里太大。
 *   这里只注册笔记里真正会用到的十几种（脚本、配置、查询、标记……），
 *   其余语言自动降级成"纯文本"，不会报错。
 *
 * 【安全性】
 *   highlight.js 返回的是**带 class 的 HTML**（`<span class="hljs-keyword">`），
 *   我们把它直接放进预览区。这里必须确保：
 *     1. 代码本身已经过 HTML 转义（highlight.js 内部会转义）；
 *     2. 用户写的语言名不能塞进 class 属性（下面用白名单过滤 + 转义）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯前端渲染。
 * ============================================================================
 */

import hljs from 'highlight.js/lib/core';

/**
 * 要注册的语言 → 对应的模块路径。
 *
 * 【为什么不直接 import 'highlight.js'（全量）】
 *   全量包含 190+ 种语言，每种都带自己的关键字表，
 *   打进产物会让首屏 JS 大出一大截。这里只挑常用的。
 */
const LANGUAGES: ReadonlyArray<readonly [name: string, loader: () => Promise<unknown>]> = [
  ['javascript', () => import('highlight.js/lib/languages/javascript')],
  ['typescript', () => import('highlight.js/lib/languages/typescript')],
  ['json', () => import('highlight.js/lib/languages/json')],
  ['python', () => import('highlight.js/lib/languages/python')],
  ['rust', () => import('highlight.js/lib/languages/rust')],
  ['bash', () => import('highlight.js/lib/languages/bash')],
  ['shell', () => import('highlight.js/lib/languages/shell')],
  ['powershell', () => import('highlight.js/lib/languages/powershell')],
  ['html', () => import('highlight.js/lib/languages/xml')],
  ['xml', () => import('highlight.js/lib/languages/xml')],
  ['css', () => import('highlight.js/lib/languages/css')],
  ['sql', () => import('highlight.js/lib/languages/sql')],
  ['markdown', () => import('highlight.js/lib/languages/markdown')],
  ['yaml', () => import('highlight.js/lib/languages/yaml')],
  ['toml', () => import('highlight.js/lib/languages/ini')],
  ['ini', () => import('highlight.js/lib/languages/ini')],
  ['go', () => import('highlight.js/lib/languages/go')],
  ['java', () => import('highlight.js/lib/languages/java')],
  ['c', () => import('highlight.js/lib/languages/c')],
  ['cpp', () => import('highlight.js/lib/languages/cpp')],
  ['csharp', () => import('highlight.js/lib/languages/csharp')],
  ['php', () => import('highlight.js/lib/languages/php')],
  ['ruby', () => import('highlight.js/lib/languages/ruby')],
  ['kotlin', () => import('highlight.js/lib/languages/kotlin')],
  ['swift', () => import('highlight.js/lib/languages/swift')],
  ['diff', () => import('highlight.js/lib/languages/diff')],
  ['dockerfile', () => import('highlight.js/lib/languages/dockerfile')],
];

/**
 * 已经注册好的语言名集合。
 *
 * 【为什么要记一份】
 *   动态 import 是**异步**的，第一次用到某语言时它可能还没加载完。
 *   在那之前如果直接 `hljs.highlight(code, { language })`，
 *   highlight.js 会抛 "Unknown language" 异常，把整个预览渲染搞挂。
 *   所以这里维护一个"已就绪"名单，没就绪就走纯文本分支。
 */
const readyLanguages = new Set<string>();

/**
 * 预加载常用语言。
 *
 * 为什么要单独预加载？
 *   动态 import 是异步的，如果等到"渲染代码块时"才加载，
 *   第一次渲染出来的代码块会是**没高亮**的（要等下一次重渲染才变）。
 *   在预览区开始渲染之前先把语言加载好，这个问题就没有了。
 */
export async function preloadLanguages(): Promise<void> {
  await Promise.all(
    LANGUAGES.map(async ([name, loader]) => {
      if (readyLanguages.has(name)) {
        return;
      }
      const module = (await loader()) as { default: unknown };
      // 同一个模块可能被注册多次（比如 xml 和 html 用的是同一个），
      // highlight.js 遇到重复注册会打警告，所以先查一下。
      if (!hljs.getLanguage(name)) {
        hljs.registerLanguage(name, module.default as never);
      }
      readyLanguages.add(name);
    }),
  );
}

/** 同步注册语言（供测试用，避免异步） */
export function registerLanguageSync(name: string, definition: unknown): void {
  if (!hljs.getLanguage(name)) {
    hljs.registerLanguage(name, definition as never);
  }
  readyLanguages.add(name);
}

/** 把语言别名归一到 highlight.js 认识的名字 */
const ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  rb: 'ruby',
  'c++': 'cpp',
  'c#': 'csharp',
  cs: 'csharp',
  sh: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  ps: 'powershell',
  yml: 'yaml',
  htm: 'html',
  golang: 'go',
  rs: 'rust',
  docker: 'dockerfile',
};

/**
 * 把 Markdown 代码块的语言标记归一化。
 *
 * @param info ``` 后面那串文字，比如 "rust ignore" 或 "js title=foo"
 * @returns highlight.js 认识的语言名；不认识或没写就是空串
 */
export function normalizeLanguage(info: string): string {
  // 只取第一段（```rust ignore 里的 rust），后面的可能是 meta
  const raw = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!raw) {
    return '';
  }
  const resolved = ALIASES[raw] ?? raw;
  // 必须已经加载好，否则会被当成未知语言
  return readyLanguages.has(resolved) ? resolved : '';
}

/**
 * 高亮一段代码。
 *
 * @param code 代码原文
 * @param lang 语言名（已归一化的）
 * @returns 带 `<span class="hljs-*">` 的 HTML；无法高亮时返回转义后的纯文本
 */
export function highlightCode(code: string, lang: string): string {
  if (lang && hljs.getLanguage(lang)) {
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      // highlight.js 偶尔会对畸形代码抛异常，降级成纯文本
    }
  }
  // 没有语言，或者出错了 → 转义成纯文本
  return escapeHtml(code);
}

/**
 * HTML 转义。
 *
 * 为什么不用 DOM 的 innerHTML = text 的写法？
 *   那要真的创建一个元素，而这里要能在**任何环境**跑（包括 Node 测试），
 *   所以手写一份最小的转义函数。
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 供测试用：当前已注册的语言名 */
export function readyLanguageNames(): string[] {
  return [...readyLanguages].sort();
}
