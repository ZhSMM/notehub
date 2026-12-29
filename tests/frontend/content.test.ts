/**
 * ============================================================================
 * 前端内容能力回归测试：图片 / 公式 / Mermaid
 * ----------------------------------------------------------------------------
 * 【为什么单独一个文件】
 *   `frontend.test.ts` 管的是"笔记的基本渲染"，
 *   这一份管的是"笔记里能放哪些东西"——图片、公式、流程图。
 *   放在一起会让那个文件太长，不好定位。
 *
 * 【怎么跑】
 *   pnpm test:frontend（脚本里显式列了两个文件）
 *
 * 【为什么这些测试重要】
 *   这几样东西有一个共同特点：**坏了不会报错，只会"悄悄不显示"**。
 *   - 图片路径解析错了 → 预览里一张图都没有，用户不知道是路径写错还是文件丢了；
 *   - 公式块丢了 data-src-line → 滚动同步遇到公式就定位错，而且不报任何错；
 *   - mermaid 源码没转义 → 图表里的尖括号会变成真的标签（注入）。
 *   所以每一项都要有断言守着。
 * ============================================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMarkdownRenderer } from '../../src/components/preview/markdownIt.ts';
import {
  isExternalSrc,
  normalizeRelative,
  percentDecode,
  resolveImageRef,
  toAssetUrl,
} from '../../src/lib/assetPath.ts';

/* ============================================================================
 *  图片路径解析（lib/assetPath.ts）
 * ==========================================================================*/

test('图片路径：相对路径按笔记所在目录解析', () => {
  const ref = resolveImageRef('assets/x.png', '工作/周报.md');
  assert.equal(ref.kind, 'asset');
  assert.equal(ref.kind === 'asset' ? ref.vaultRelPath : '', '工作/assets/x.png');
});

test('图片路径：库根下的笔记，assets 就在库根', () => {
  const ref = resolveImageRef('assets/x.png', '周报.md');
  assert.equal(ref.kind === 'asset' ? ref.vaultRelPath : '', 'assets/x.png');
});

test('图片路径：越界的路径被拒绝', () => {
  // 这是路径穿越攻击的入口，必须挡下来
  const ref = resolveImageRef('../../../Windows/System32/x.png', '工作/周报.md');
  assert.equal(ref.kind, 'invalid');
});

test('图片路径：绝对路径被拒绝', () => {
  assert.equal(resolveImageRef('/etc/passwd', 'a.md').kind, 'invalid');
  assert.equal(resolveImageRef('C:/Windows/x.png', 'a.md').kind, 'invalid');
});

test('图片路径：外链原样交给浏览器', () => {
  const ref = resolveImageRef('https://example.com/a.png', 'a.md');
  assert.equal(ref.kind, 'external');
  assert.equal(resolveImageRef('data:image/png;base64,AAA', 'a.md').kind, 'external');
});

test('图片路径：空路径被判为非法', () => {
  assert.equal(resolveImageRef('   ', 'a.md').kind, 'invalid');
});

test('图片路径：先解码再解析（markdown-it 已经编码过一次）', () => {
  // markdown-it 的 image 规则会对 src 调 normalizeLink，把中文编码成 %E7%A4%BA…
  // 如果我们不解码就再编码一次，就会变成 %25E7…（双重编码），文件根本找不到。
  const ref = resolveImageRef('assets/%E7%A4%BA%E4%BE%8B%E5%9B%BE.png', '周报.md');
  assert.equal(ref.kind, 'asset');
  assert.equal(ref.kind === 'asset' ? ref.vaultRelPath : '', 'assets/示例图.png');
  // 拼出来的 URL 必须是**只编码一次**的
  assert.ok(
    !toAssetUrl('assets/示例图.png').includes('%25'),
    '不能双重编码',
  );
});

test('图片路径：解码后要重新校验协议', () => {
  // 编码过的 javascript%3Aalert(1) 长得不像危险协议，markdown-it 会放它过关；
  // 我们解码之后如果直接输出，就变成了真正的 javascript: 协议（有害）。
  const ref = resolveImageRef('javascript%3Aalert(1)', 'a.md');
  assert.equal(ref.kind, 'external');
  assert.equal(ref.kind === 'external' ? ref.src : '', 'javascript:alert(1)');
});

test('图片路径：百分号解码', () => {
  assert.equal(percentDecode('assets/%E7%A4%BA%E4%BE%8B%E5%9B%BE.png'), 'assets/示例图.png');
  assert.equal(percentDecode('assets/a%20b.png'), 'assets/a b.png');
  assert.equal(percentDecode('100%'), '100%', '不合法的转义原样保留');
});

test('图片路径：规范化会处理 . 和 ..', () => {
  assert.equal(normalizeRelative('工作', './assets/x.png'), '工作/assets/x.png');
  assert.equal(normalizeRelative('工作/子', '../x.png'), '工作/x.png');
  assert.equal(normalizeRelative('', '../x.png'), null, '越出起点必须返回 null');
});

test('图片路径：外链判定', () => {
  assert.equal(isExternalSrc('https://a.com/x.png'), true);
  assert.equal(isExternalSrc('//a.com/x.png'), true);
  assert.equal(isExternalSrc('assets/x.png'), false);
});

test('图片 URL：路径分段编码，空格和中文不会断', () => {
  const url = toAssetUrl('工作/assets/图 1.png');
  assert.ok(url.startsWith('http://nhasset.localhost/'));
  assert.ok(url.includes('%E5%9B%BE'), '中文要编码');
  assert.ok(url.includes('%20'), '空格要编码');
  assert.ok(url.includes('/'), '目录分隔符要保留');
});

/* ============================================================================
 *  图片渲染（components/preview/imageRule.ts）
 * ==========================================================================*/

test('图片渲染：相对路径变成协议 URL', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: '工作/周报.md' }));
  const html = md.render('![说明](assets/x.png)');
  assert.ok(html.includes('nhasset.localhost'), '应该用协议 URL');
  assert.ok(html.includes('class="note-image"'));
});

test('图片渲染：越界路径给出可见提示而不是碎图', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: 'a.md' }));
  const html = md.render('![](../secret.png)');
  assert.ok(html.includes('note-image-broken'), '应该显示提示');
  assert.ok(!html.includes('<img'), '越界的图片不能真的渲染出来');
});

test('图片渲染：危险协议被挡掉', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: 'a.md' }));
  const html = md.render('![x](javascript:alert(1))');
  // markdown-it 的**分词器**就会先一步挡掉危险协议：
  // 它根本不生成 image token，整段按普通文字输出。
  // 所以这里断言的是"没有渲染成图片"，而不是"没有出现这个字符串"——
  // 提示文字里会原样显示用户写的地址（那是转义后的纯文本，不是属性）。
  assert.ok(!html.includes('<img'), '危险协议不能渲染成图片');
  assert.ok(!html.includes('src="javascript:'), '不能把 javascript: 放进 src');
});

test('图片渲染：file: 协议同样被挡掉', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: 'a.md' }));
  const html = md.render('![x](file:///C:/Windows/System32/x.png)');
  assert.ok(!html.includes('<img'), 'file: 不能用来读本地文件');
});

test('图片渲染：编码过的危险协议解码后仍被挡掉', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: 'a.md' }));
  // markdown-it 放过了 `javascript%3Aalert(1)`（编码后不像危险协议），
  // 我们解码之后必须重新校验，否则就把它放行成真的 javascript: 协议了。
  const html = md.render('![x](javascript%3Aalert(1))');
  assert.ok(!html.includes('src="javascript:'), '解码后仍然不能放进 src');
  assert.ok(html.includes('note-image-broken'), '应该显示拒绝提示');
});

test('图片渲染：alt 文字里的尖括号被转义', () => {
  const md = createMarkdownRenderer(undefined, () => ({ noteRelPath: 'a.md' }));
  const html = md.render('![<b>x</b>](assets/a.png)');
  assert.ok(!html.includes('<b>x</b>'), 'alt 里的标签必须转义');
  assert.ok(html.includes('&lt;b&gt;'));
});

/* ============================================================================
 *  公式（components/preview/katexPlugin.ts）
 * ==========================================================================*/

test('公式：行内公式被渲染成 KaTeX', () => {
  const md = createMarkdownRenderer();
  const html = md.render('质能方程 $E = mc^2$ 很有名。');
  assert.ok(html.includes('katex'), '应该出现 KaTeX 的标记');
  assert.ok(html.includes('math-inline'));
});

test('公式：独立成块的公式带 data-src-line', () => {
  const md = createMarkdownRenderer();
  const html = md.render('$$\n\\int_0^1 x dx\n$$');
  assert.ok(html.includes('math-block'));
  assert.ok(html.includes('data-src-line'), '块级公式必须保住源码行号（滚动同步靠它）');
});

test('公式：单行块级公式也能识别', () => {
  const md = createMarkdownRenderer();
  const html = md.render('$$ a^2 + b^2 = c^2 $$');
  assert.ok(html.includes('math-block'));
});

test('公式：价钱里的 $ 不会被当成公式', () => {
  const md = createMarkdownRenderer();
  const html = md.render('花了 $100 和 $200 买的东西。');
  assert.ok(!html.includes('katex'), '不能把价钱当公式');
  assert.ok(html.includes('$100'), '原文要保留');
});

test('公式：代码块里的 $ 不会被当成公式', () => {
  const md = createMarkdownRenderer();
  const html = md.render('```\nconst a = $x;\n```');
  assert.ok(!html.includes('katex'), '代码块里的内容不解析公式');
});

test('公式：行内代码里的 $ 不会被当成公式', () => {
  const md = createMarkdownRenderer();
  const html = md.render('用 `$x` 表示变量');
  assert.ok(!html.includes('katex'), '行内代码里的内容不解析公式');
});

test('公式：写错的公式不会让渲染崩掉', () => {
  const md = createMarkdownRenderer();
  const html = md.render('$\\frac{1}{$');
  assert.ok(html.length > 0, '至少要渲染出点什么，不能抛异常');
});

/* ============================================================================
 *  Mermaid（components/preview/mermaidPlugin.ts）
 * ==========================================================================*/

test('mermaid：代码块变成占位块并保住行号', () => {
  const md = createMarkdownRenderer();
  const html = md.render('```mermaid\ngraph TD\n  A --> B\n```');
  assert.ok(html.includes('mermaid-block'), '应该输出占位块');
  assert.ok(html.includes('data-src-line'), '必须保住源码行号');
  assert.ok(html.includes('data-mermaid='), '源码要带在属性里给异步渲染用');
  assert.ok(!html.includes('hljs'), 'mermaid 不该走代码高亮');
});

test('mermaid：源码里的尖括号不会变成标签', () => {
  const md = createMarkdownRenderer();
  const html = md.render('```mermaid\ngraph TD\n  A["<b>x</b>"] --> B\n```');
  assert.ok(!html.includes('<b>x</b>'), '源码必须被转义，不能变成真的标签');
});

test('mermaid：普通代码块不受影响', () => {
  const md = createMarkdownRenderer();
  const html = md.render('```rust\nfn main() {}\n```');
  assert.ok(!html.includes('mermaid-block'));
  assert.ok(html.includes('hljs'), '普通代码块仍然要高亮');
});
