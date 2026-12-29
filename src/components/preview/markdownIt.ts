/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * markdown-it 渲染器的配置 + 两个自定义插件。
 *
 * 渲染管线见 DESIGN.md §9.3：
 *
 *   content 字符串
 *     ├─→ 剥离 front-matter（frontMatter.ts）
 *     └─→ markdown-it().render(body)
 *           ├─ markdown-it-anchor      标题锚点（可以点标题跳到目录位置）
 *           ├─ markdown-it-task-lists 任务列表（- [ ] / - [x]）
 *           ├─ wikilinkPlugin（本文）  [[双链]] → 可点击的链接
 *           └─ sourceLinePlugin（本文）给块级元素加 data-src-line，供滚动同步用
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * **安全性**：markdown-it 默认 `html: false`，原始 HTML 会被转义成文本，
 * 不会执行。自定义插件渲染出来的属性值也一律用 `md.utils.escapeHtml` 转义，
 * 因为标题是用户自己写的文本。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯前端渲染（双链的"存不存在"由 wikilinkStore 提供内存映射）。
 * ============================================================================
 */

import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import taskLists from 'markdown-it-task-lists';
import type { WikilinkLookup } from '../../store/wikilinkStore';
// 注意这里的 `.ts` 后缀：不是笔误。
//   前端的单元测试用 Node 自带的**类型剥离**直接跑 .ts 文件，
//   Node 的模块解析要求相对路径**带扩展名**（包里用不带扩展名的写法，
//   在 Node 里会报 ERR_MODULE_NOT_FOUND）。
//   tsconfig 开了 allowImportingTsExtensions 才允许这么写（因为本项目 noEmit）。
import { highlightCode, normalizeLanguage } from './highlight.ts';
import { installImageRenderer, type ImageContext } from './imageRule.ts';
import { katexPlugin } from './katexPlugin.ts';
import { isMermaidLang, renderMermaidPlaceholder } from './mermaidPlugin.ts';

/**
 * 生成标题锚点的 slug。
 *
 * markdown-it-anchor 自带的默认 slugify 会用 encodeURIComponent，
 * 中文标题会变成 "%E6%B3%A8%E8%A7%A3" 这种天书。
 * 我们自己写一个：保留中文和字母数字，其余换成短横线。
 */
function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    // 去掉 Windows 文件名不允许出现的一批符号
    .replace(/[\\/:*?"<>|!@#$%^&()+=[\]{};',.]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** 双链插件需要的"解析器"：给定标题，返回它在库里存不存在 */
export type WikilinkResolver = (title: string) => WikilinkLookup;

/** 双链 token 里携带的信息 */
interface WikilinkMeta {
  /** 用户写的原始标题 */
  title: string;
  /** 显示用的别名（`[[标题|别名]]` 里的别名），没有就是空串 */
  alias: string;
}

/**
 * 读取 token 上的双链信息。
 *
 * token.meta 在 @types/markdown-it 里是 any，所以这里先当成 unknown 收进来，
 * 再用 typeof 做运行时收窄，保证后面拿到的一定是字符串。
 * （不直接写 any，是为了不把类型检查关掉。）
 */
function readWikilinkMeta(token: { meta?: unknown }): WikilinkMeta {
  const meta = token.meta as Partial<WikilinkMeta> | undefined;
  return {
    title: typeof meta?.title === 'string' ? meta.title : '',
    alias: typeof meta?.alias === 'string' ? meta.alias : '',
  };
}

/**
 * 双链插件：把 `[[标题]]` 和 `[[标题|别名]]` 变成链接。
 *
 * 实现方式是一个**内联规则**（inline rule）：
 *   markdown-it 解析正文时，会按顺序尝试各种内联规则，
 *   我们把这条规则插在 'link' 规则**前面**，
 *   这样 `[[...]]` 会被我们先接管，不会被当成普通的 "[文字]" 链接。
 *
 * @param md markdown-it 实例
 * @param resolve 标题解析器（读内存里的映射表，不会发请求）
 */
export function wikilinkPlugin(md: MarkdownIt, resolve: WikilinkResolver): void {
  // ---- 内联规则：识别 [[...]] ----
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const start = state.pos;
    const src = state.src;

    // 必须是两个连续的 '['
    if (src.charCodeAt(start) !== 0x5b || src.charCodeAt(start + 1) !== 0x5b) {
      return false;
    }

    // 找结尾的 ']]'
    const end = src.indexOf(']]', start + 2);
    if (end === -1) {
      return false;
    }

    const raw = src.slice(start + 2, end);
    if (!raw.trim()) {
      // 空的双链（`[[]]`）不当回事
      return false;
    }

    if (!silent) {
      // '|' 前面是标题，后面是显示用的别名
      const pipeIndex = raw.indexOf('|');
      const title = (pipeIndex === -1 ? raw : raw.slice(0, pipeIndex)).trim();
      const alias = pipeIndex === -1 ? '' : raw.slice(pipeIndex + 1).trim();

      const token = state.push('wikilink', '', 0);
      token.meta = { title, alias } satisfies WikilinkMeta;
    }

    // 无论 silent 与否都要推进位置，否则会死循环
    state.pos = end + 2;
    return true;
  });

  // ---- 渲染规则：把 wikilink token 变成 <a> ----
  md.renderer.rules.wikilink = (tokens, index) => {
    const meta = readWikilinkMeta(tokens[index]);
    const resolved = resolve(meta.title);
    const label = meta.alias || meta.title;
    const escape = md.utils.escapeHtml;

    // 目标不存在 → 加一个"未创建"的类名（虚线下划线 + 弱化颜色）
    const className = resolved.exists ? 'wikilink' : 'wikilink wikilink--missing';

    return (
      `<a href="#" class="${className}"` +
      ` data-wikilink="${escape(meta.title)}"` +
      ` data-wikilink-resolved="${escape(resolved.uid ?? '')}">` +
      `${escape(label)}</a>`
    );
  };
}

/**
 * 源码行号插件：给顶层块级元素加上 `data-src-line="起始行"`。
 *
 * 【为什么需要它】
 *   滚动同步要解决的是"编辑器里的第 N 行，对应预览里的哪一块"。
 *   markdown-it 的 token.map 正好记录了每个块对应的**源码行区间**，
 *   我们把起始行写进 HTML 的 data-src-line 属性，
 *   之后就能用行号在两边来回对齐。
 *
 * 【哪些块要加】
 *   只给"顶层"的块加：标题、段落、引用、列表项、代码块、表格、分隔线。
 *   嵌套在里面的块不加，否则行号会重复。
 */
export function sourceLinePlugin(md: MarkdownIt): void {
  md.core.ruler.push('source_line', (state) => {
    // 只处理顶层 token（level === 0）
    const topLevelTokens = state.tokens.filter((token) => token.level === 0);

    for (const token of topLevelTokens) {
      // map 为 null 表示这个块没有对应的源码行（例如 html_block）→ 跳过
      if (!token.map) {
        continue;
      }
      // 起始行：markdown-it 的行号从 0 开始，HTML 里习惯用 1 开始
      const startLine = token.map[0] + 1;
      token.attrSet('data-src-line', String(startLine));
    }
  });
}

/**
 * 代码块渲染规则：给代码上色，同时**保住 data-src-line**。
 *
 * 【为什么不能直接用 markdown-it 的 `highlight` 选项】
 *   markdown-it 的 fence 规则里有一段这样的逻辑：
 *   ```js
 *   if (highlighted.indexOf('<pre') === 0) { return highlighted + '\n'; }
 *   ```
 *   也就是说，只要 `highlight` 回调返回的字符串**以 `<pre` 开头**，
 *   markdown-it 就把它**原样吐出去**，**不会**再往 `<pre>` 上加 token 的属性。
 *   而 `data-src-line` 正是加在 token 上的 —— 这么写的话，
 *   代码块就**悄悄丢掉**了源码行号，滚动同步遇到代码块时会定位错，
 *   而且不会报任何错。
 *
 *   所以这里**自己写 fence 渲染规则**：手动把 token.attrs 拼回去，
 *   再把高亮后的代码放进去。
 *
 * 【为什么语言是在"渲染时"判断的，而不是"创建渲染器时"】
 *   代码高亮的语言模块是**动态加载**的（highlight.js 的语言包很大，
 *   不可能全部打进首屏）。如果创建渲染器时就决定"这个语言不支持"，
 *   那等语言加载完了，代码块还是不会高亮。
 *   所以 normalizeLanguage 在**每次渲染**的时候问一次"现在准备好了吗"。
 */
function installFenceRenderer(md: MarkdownIt): void {
  // 直接赋值给 rules.fence，TypeScript 会自动推断出 tokens / idx 的类型
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = token.info ? md.utils.unescapeAll(token.info).trim() : '';
    const lang = normalizeLanguage(info);

    // 【mermaid 要在这里分叉】
    //   mermaid 图表不能像普通代码块那样高亮——它要渲染成 SVG，
    //   而且渲染是异步的（见 mermaidPlugin.ts 的说明）。
    //   所以这里只输出一个"占位 div"，真正的渲染交给异步那一段。
    if (isMermaidLang(info)) {
      return renderMermaidPlaceholder(md, token);
    }

    const highlighted = highlightCode(token.content, lang);

    // 把 token 上的属性一个个拼出来（跳过 class —— class 我们自己拼，免得出现两个 class）
    const attrs: string[] = [];
    for (const [name, value] of token.attrs ?? []) {
      if (name === 'class') {
        continue;
      }
      attrs.push(`${md.utils.escapeHtml(name)}="${md.utils.escapeHtml(value)}"`);
    }
    // data-src-line 就在这里被保住 —— 滚动同步全靠它
    const attrString = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';

    const langClass = lang ? ` class="language-${lang}"` : '';
    return `<pre${attrString} class="hljs"><code${langClass}>${highlighted}</code></pre>\n`;
  };
}

/**
 * 创建渲染器。
 *
 * 为什么要用工厂函数而不是直接导出一个常量？
 *   因为 markdown-it 实例内部是有状态的（插件会往里面注册规则）。
 *   每个渲染器实例各自独立，测试里可以随便造新的，不用担心互相污染。
 *
 * @param resolve 双链解析器（可传 null 表示不启用双链）
 * @param getImageContext 取"当前笔记在哪"的函数（图片要按笔记目录解析相对路径）
 */
export function createMarkdownRenderer(
  resolve?: WikilinkResolver,
  getImageContext?: () => ImageContext,
): MarkdownIt {
  const md = new MarkdownIt({
    // 关闭原始 HTML：用户文件里的 <script> 之类会被转义，不会被执行
    html: false,
    // 自动识别裸链接（比如 www.example.com），写笔记时很省事
    linkify: true,
    // 单个换行不转成 <br>：Markdown 传统语义是"段落内换行不换行"
    breaks: false,
    // 不做智能标点替换，避免中文标点被改掉
    typographer: false,
  });

  // 标题加锚点：渲染后 <h2> 上会带 id="标题-slug"，方便做目录跳转
  md.use(anchor, {
    level: [1, 2, 3, 4, 5, 6],
    slugify,
  });

  // 任务列表：- [ ] 未完成 / - [x] 已完成
  md.use(taskLists, { label: true, labelAfter: true });

  // 双链：[[标题]] / [[标题|别名]]
  if (resolve) {
    md.use((instance) => wikilinkPlugin(instance, resolve));
  }

  // 公式：$...$ / $$...$$
  md.use(katexPlugin);

  // 源码行号：给块级元素加 data-src-line（滚动同步要用）
  md.use(sourceLinePlugin);

  // 代码高亮：自己写 fence 规则，保住 data-src-line 的同时给代码上色
  installFenceRenderer(md);

  // 图片：相对路径 → 后端自定义协议的 URL（越界路径会被拒绝并给出提示）
  if (getImageContext) {
    installImageRenderer(md, getImageContext);
  }

  return md;
}
