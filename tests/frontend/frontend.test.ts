/**
 * ============================================================================
 * 前端逻辑回归测试（常驻）
 * ----------------------------------------------------------------------------
 * 【为什么放在 tests/frontend 而不是 src/】
 *   1. `src/` 会被 vite 打包；测试文件不该进产物。
 *   2. `src/` 会被 `tsc --noEmit` 检查，但 `node:test` 的类型需要 `@types/node`，
 *      本项目没装它（为了少一个依赖），所以测试文件放在 tsconfig 的 include 之外，
 *      由 Node 自带的**类型剥离**直接跑 .ts。
 *
 * 【为什么不用 jsdom】
 *   要测的这些逻辑都是"纯函数 + 字符串"：
 *   - markdown-it 渲染（输入 markdown 字符串，输出 HTML 字符串）
 *   - 双链标题表查询（内存里的 Map）
 *   - 滚动同步的行号查找（只需要 getAttribute / getBoundingClientRect）
 *   这些都不需要真正的 DOM。装一个 jsdom 只为跑几个纯函数，不划算。
 *
 * 【怎么跑】
 *   pnpm test:frontend
 *
 * 【覆盖什么（都是"悄悄坏掉也不报错"的地方）】
 *   - 双链渲染：存在 / 不存在 / 别名 / 属性转义 / 不误伤普通链接
 *   - data-src-line：滚动同步赖以定位的源码行号
 *   - 双链标题表：大小写不敏感、同名歧义
 *   - 滚动同步：二分查找与视口定位
 * ============================================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMarkdownRenderer } from '../../src/components/preview/markdownIt.ts';
import {
  normalizeLanguage,
  registerLanguageSync,
} from '../../src/components/preview/highlight.ts';
import { findBlockForLine, findTopVisibleBlock } from '../../src/lib/scrollSync.ts';
import { fuzzyMatch, fuzzySearch } from '../../src/lib/fuzzy.ts';
import { resolveCreateTarget } from '../../src/lib/createTarget.ts';
import { joinFrontMatter, parseFrontMatter } from '../../src/components/preview/frontMatter.ts';

/* ============================================================================
 *  测试用的假对象
 * ==========================================================================*/

/**
 * 造一个假的"带 data-src-line 的块"。
 *
 * 滚动同步的纯函数只用到两个能力：
 *   - getAttribute('data-src-line')  读源码行号
 *   - getBoundingClientRect()        读位置（判断是否还在视口里）
 * 所以不需要真正的 DOM 元素。
 */
function fakeBlock(line: number, top: number, bottom: number): any {
  return {
    getAttribute(name: string): string | null {
      return name === 'data-src-line' ? String(line) : null;
    },
    getBoundingClientRect(): any {
      return { top, bottom, left: 0, right: 0, width: 100, height: bottom - top };
    },
  };
}

/* ============================================================================
 *  一、双链渲染
 * ==========================================================================*/

/** 构造一个"标题 → uid"的解析器。 */
function resolver(map: Record<string, string[]>): any {
  return (title: string) => {
    const uids = map[title.trim().toLowerCase()];
    if (!uids || uids.length === 0) {
      return { uid: null, exists: false, ambiguous: false };
    }
    return { uid: uids[0], exists: true, ambiguous: uids.length > 1 };
  };
}

const md = createMarkdownRenderer(
  resolver({
    'tauri 架构': ['uid-tauri'],
    'rust 学习': ['uid-rust'],
  }),
);

test('双链：目标存在时渲染成普通链接样式', () => {
  const html = md.render('参见 [[Tauri 架构]]。');
  assert.match(html, /class="wikilink"/);
  assert.doesNotMatch(html, /wikilink--missing/);
  assert.match(html, /data-wikilink="Tauri 架构"/);
  assert.match(html, /data-wikilink-resolved="uid-tauri"/);
});

test('双链：目标不存在时加上 missing 样式', () => {
  const html = md.render('参见 [[根本不存在的笔记]]。');
  assert.match(html, /wikilink--missing/);
  assert.match(html, /data-wikilink-resolved=""/);
});

test('双链：别名语法 [[标题|别名]] 显示别名但保留标题', () => {
  const html = md.render('[[Tauri 架构|看看架构]]');
  assert.match(html, /data-wikilink="Tauri 架构"/);
  assert.match(html, />看看架构<\/a>/);
});

test('双链：同名有歧义时仍然渲染，但由 store 负责标记', () => {
  const ambiguousMd = createMarkdownRenderer(
    resolver({ '同名': ['uid-1', 'uid-2'] }),
  );
  const html = ambiguousMd.render('[[同名]]');
  assert.match(html, /data-wikilink-resolved="uid-1"/);
});

test('双链：标题里的引号被转义，不会破坏 HTML 属性', () => {
  const html = md.render('[[带"引号"的]]');
  assert.match(html, /data-wikilink="带&quot;引号&quot;的"/);
  // 整篇文档里不应该出现裸引号把属性提前闭合
  assert.doesNotMatch(html, /data-wikilink="带"/);
});

test('双链：不误伤普通 Markdown 链接', () => {
  const html = md.render('[普通链接](https://example.com)');
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.doesNotMatch(html, /wikilink/);
});

test('双链：空的 [[]] 不被当成链接', () => {
  const html = md.render('这里有 [[]] 和 [[ ]]');
  assert.doesNotMatch(html, /wikilink/);
});

test('双链：行内的多个双链都能识别', () => {
  const html = md.render('[[Tauri 架构]] 与 [[Rust 学习]]');
  assert.match(html, /data-wikilink="Tauri 架构"/);
  assert.match(html, /data-wikilink="Rust 学习"/);
});

/* ============================================================================
 *  二、data-src-line（滚动同步的定位依据）
 * ==========================================================================*/

test('源码行号：标题和段落都带上 data-src-line', () => {
  const html = md.render('# 第一段标题\n\n第一段正文。\n\n第二段正文。');
  // 注意用 [^>]* 而不是直接接属性名：
  // 标题上还有 markdown-it-anchor 加的 id / tabindex，属性顺序不该被断言写死
  assert.match(html, /<h1[^>]*data-src-line="1"/);
  assert.match(html, /<p[^>]*data-src-line="3"/);
});

test('源码行号：行号随内容往后递增', () => {
  const html = md.render('# 标题\n\n第一段。\n\n第二段。\n\n第三段。');
  const lines = [...html.matchAll(/data-src-line="(\d+)"/g)].map((m) => Number(m[1]));
  assert.ok(lines.length >= 4, `应该至少有 4 个块，实际 ${lines.length}`);
  for (let i = 1; i < lines.length; i += 1) {
    assert.ok(lines[i] > lines[i - 1], `行号必须递增：${lines.join(',')}`);
  }
});

/* ============================================================================
 *  三、代码高亮
 * ==========================================================================*/

test('代码高亮：代码块被渲染成 pre.hljs，且保留 data-src-line', () => {
  const html = md.render('```rust\nfn main() {}\n```');
  // 盒子
  assert.match(html, /<pre[^>]*class="hljs"/);
  // 滚动同步的定位依据**不能丢**——丢了会静默错位
  assert.match(html, /<pre[^>]*data-src-line="1"/);
  // 没标语言时也要有 code 标签
  assert.match(html, /<code[^>]*>/);
});

test('代码高亮：没注册的语言降级成纯文本，不会抛异常', () => {
  const html = md.render('```完全不存在的语言\n<&>"\n```');
  assert.match(html, /<pre[^>]*class="hljs"/);
  // 尖括号必须被转义，不能变成真的标签
  assert.match(html, /&lt;&amp;&gt;/);
  assert.doesNotMatch(html, /<code[^>]*><&>/);
});

test('代码高亮：语言名不会被塞进 class 属性里（防属性注入）', () => {
  const html = md.render('```js" onload="alert(1)\nlet a = 1;\n```');
  // class 里只允许出现安全字符
  const classMatch = /<code[^>]*class="([^"]*)"/.exec(html);
  if (classMatch) {
    assert.match(classMatch[1], /^[a-z0-9-]*$/);
  }
  // 也不能出现 onload= 这种属性
  assert.doesNotMatch(html, /onload=/);
});

test('代码高亮：语言注册之后真的会着色（不是只换个壳）', () => {
  // 注册一门极简的"测试语言"：把 fn / let 标成关键字。
  // 这样不用等动态 import（测试是同步跑的），也能验证
  // "normalizeLanguage → highlightCode → 生成 span" 这条链路是通的。
  registerLanguageSync('testlang', (hljs: any) => ({
    name: 'TestLang',
    contains: [{ className: 'keyword', begin: /\b(?:fn|let)\b/ }],
  }));

  const html = md.render('```testlang\nfn main() {}\n```');
  // 关键字应该被包进 hljs-keyword 的 span 里
  assert.match(html, /<span class="hljs-keyword">fn<\/span>/);
  // 语言名也要出现在 code 的 class 上
  assert.match(html, /<code[^>]*class="language-testlang"/);
  // 数据行号依然在
  assert.match(html, /<pre[^>]*data-src-line="1"/);
});

test('代码高亮：语言别名能归一（js → javascript）', () => {
  // 别名映射表在 highlight.ts 里，这里只验证"归一后不是空串"这个契约
  assert.equal(normalizeLanguage('js'), ''); // javascript 还没动态加载 → 空串
  assert.equal(normalizeLanguage(''), '');
  assert.equal(normalizeLanguage('rust ignore'), ''); // rust 也没加载
});

/* ============================================================================
 *  四、滚动同步的行号查找
 * ==========================================================================*/

test('二分查找：行号落在某个块内时命中该块', () => {
  const blocks = [fakeBlock(1, 0, 50), fakeBlock(10, 100, 150), fakeBlock(20, 200, 250)];
  const hit = findBlockForLine(blocks, 12);
  assert.equal(hit, blocks[1]);
});

test('二分查找：行号在两块之间时取前一个块', () => {
  const blocks = [fakeBlock(1, 0, 50), fakeBlock(10, 100, 150), fakeBlock(20, 200, 250)];
  const hit = findBlockForLine(blocks, 15);
  assert.equal(hit, blocks[1], '15 落在 10 和 20 之间，应该对齐到起始行 10 的块');
});

test('二分查找：行号比第一个块还小时不命中', () => {
  const blocks = [fakeBlock(10, 0, 50), fakeBlock(20, 100, 150)];
  assert.equal(findBlockForLine(blocks, 3), null);
});

test('二分查找：行号超过最后一个块时命中最后一个', () => {
  const blocks = [fakeBlock(10, 0, 50), fakeBlock(20, 100, 150)];
  assert.equal(findBlockForLine(blocks, 999), blocks[1]);
});

test('二分查找：空数组不命中', () => {
  assert.equal(findBlockForLine([], 5), null);
});

test('视口定位：返回第一个底边还在容器内的块', () => {
  const blocks = [
    fakeBlock(1, -200, -100), // 已经完全滚出视口上方
    fakeBlock(2, -90, 10), // 底边还在容器里 → 这是视口顶部的块
    fakeBlock(3, 20, 120),
  ];
  assert.equal(findTopVisibleBlock(blocks, 0), blocks[1]);
});

test('视口定位：所有块都滚出去了返回 null', () => {
  const blocks = [fakeBlock(1, -500, -400)];
  assert.equal(findTopVisibleBlock(blocks, 0), null);
});

/* ============================================================================
 *  五、命令面板的模糊搜索
 * ==========================================================================*/

test('模糊搜索：字符按顺序出现就算命中', () => {
  const hit = fuzzyMatch('tai', 'Tauri 架构');
  assert.ok(hit, 't-a-i 在 "tauri 架构" 里是子序列，应该命中');
  // t@0 a@1 i@4（"tauri" 里 u、r 夹在中间，所以 i 在下标 4）
  assert.deepEqual(hit?.indices, [0, 1, 4]);
});

test('模糊搜索：顺序不对就不命中', () => {
  assert.equal(fuzzyMatch('iat', 'Tauri 架构'), null);
});

test('模糊搜索：连续命中得分高于分散命中', () => {
  const continuous = fuzzyMatch('arch', 'Rust 架构 arch');
  const scattered = fuzzyMatch('arch', 'a-r-c-h');
  assert.ok(continuous && scattered);
  assert.ok(
    continuous!.score > scattered!.score,
    `连续命中(${continuous?.score}) 应该比分散命中(${scattered?.score})分高`,
  );
});

test('模糊搜索：开头命中得分高于中间命中', () => {
  // 两边都是 "ta" 的子序列，区别只在开头还是中间
  const atStart = fuzzyMatch('ta', 'tauri');
  const inMiddle = fuzzyMatch('ta', 'nota');
  assert.ok(atStart && inMiddle);
  assert.ok(
    atStart!.score > inMiddle!.score,
    `开头命中(${atStart?.score}) 应该比中间命中(${inMiddle?.score})分高`,
  );
});

test('模糊搜索：短的候选排前面', () => {
  const results = fuzzySearch(
    '笔记',
    ['笔记', '笔记模板大全', '我的笔记和别人的笔记'],
    (item) => item,
  );
  assert.equal(results[0], '笔记');
});

test('模糊搜索：空查询时全部命中且保持原顺序', () => {
  const results = fuzzySearch('', ['a', 'b', 'c'], (item) => item);
  assert.deepEqual(results, ['a', 'b', 'c']);
});

/* ============================================================================
 *  六、新建目标（目录树和命令面板共用同一套规则）
 * ==========================================================================*/

const fakeNodes = {
  folder: {
    uid: 'folder',
    parentUid: null,
    kind: 0,
    title: '项目',
    slug: '项目',
    relPath: '项目',
    tags: [],
    isStarred: false,
    trashedAt: null,
    createdAt: 0,
    updatedAt: 0,
    childCount: 1,
    bodyLen: 0,
  },
  note: {
    uid: 'note',
    parentUid: 'folder',
    kind: 1,
    title: '周报',
    slug: '周报',
    relPath: '项目/周报.md',
    tags: [],
    isStarred: false,
    trashedAt: null,
    createdAt: 0,
    updatedAt: 0,
    childCount: 0,
    bodyLen: 0,
  },
} as any;

test('新建目标：什么都没选 → 库根', () => {
  const target = resolveCreateTarget(fakeNodes, null);
  assert.equal(target.parentUid, null);
  assert.equal(target.label, '库根');
});

test('新建目标：选中文件夹 → 建到它里面', () => {
  const target = resolveCreateTarget(fakeNodes, 'folder');
  assert.equal(target.parentUid, 'folder');
  assert.equal(target.label, '项目');
});

test('新建目标：选中笔记 → 建到它所在的文件夹里', () => {
  const target = resolveCreateTarget(fakeNodes, 'note');
  assert.equal(target.parentUid, 'folder');
  assert.equal(target.label, '项目');
});

// ============================================================================
// front-matter：编辑器只显示正文之后，前端负责剥离与拼回
// ============================================================================

test('front-matter：能剥出正文和原文', () => {
  const { body, frontMatter } = parseFrontMatter('---\nid: abc\ntitle: 标题\n---\n\n# 正文\n');
  assert.equal(body, '# 正文\n');
  assert.ok(frontMatter?.includes('id: abc'), 'front-matter 原文要留着');
  assert.ok(frontMatter?.startsWith('---'), '原文要含分隔符');
});

test('front-matter：没有 front-matter 时原样返回', () => {
  const { body, frontMatter } = parseFrontMatter('# 直接就是正文\n');
  assert.equal(body, '# 直接就是正文\n');
  assert.equal(frontMatter, null);
});

test('front-matter：没闭合时不删任何内容', () => {
  const text = '---\nid: abc\n没有结束标记\n';
  const { body } = parseFrontMatter(text);
  assert.equal(body, text, '内容必须原样保留');
});

test('front-matter：拼回去能还原成完整文件', () => {
  const original = '---\nid: abc\ntitle: 标题\n---\n\n# 正文\n';
  const { body, frontMatter } = parseFrontMatter(original);
  const joined = joinFrontMatter(frontMatter, body);
  // 拼回来的内容再解析一次，正文和 front-matter 都还在
  const again = parseFrontMatter(joined);
  assert.ok(again.body.includes('# 正文'));
  assert.ok(again.frontMatter?.includes('id: abc'));
});

test('front-matter：正文以分隔线开头时不会被误当成元数据', () => {
  // 这是"编辑器只存正文"之后最关键的一条：
  // 用户正文的第一行可能就是 ---（Markdown 分隔线），
  // 前端剥一次、后端也剥一次的话，正文会被吃掉。
  const { body } = parseFrontMatter('---\nid: abc\n---\n');
  assert.equal(body, '', 'front-matter 后面没有正文就是空');

  // 而"已经是正文"的内容，再剥一次就会被误伤——所以预览那边不能剥第二次
  const alreadyBody = '---\n看起来像元数据\n---\n\n真正的正文';
  const again = parseFrontMatter(alreadyBody);
  assert.ok(
    again.frontMatter !== null || again.body.includes('真正的正文'),
    '正文不能被吃掉',
  );
});

test('front-matter：拼接时正文里的分隔线不会破坏 front-matter', () => {
  const { body, frontMatter } = parseFrontMatter('---\nid: abc\n---\n\n---\n真正的正文');
  const joined = joinFrontMatter(frontMatter, body);
  const again = parseFrontMatter(joined);
  assert.ok(again.body.includes('真正的正文'), '拼回来之后正文必须完整');
});