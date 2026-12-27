// 验收脚本 17：代码高亮
//
// 【要验什么】
//   1. 带语言标记的代码块被着色（出现 hljs-keyword 之类的 span）；
//   2. 没标语言的代码块退化成纯文本（不崩、不乱标）；
//   3. **代码块仍然带 data-src-line** —— 滚动同步全靠它，
//      自定义 fence 渲染器最容易把它弄丢，而且丢了不报错。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };

  // 打开「欢迎」（正文里有一段 rust 代码）
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('欢迎'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到「欢迎」' });
  row.querySelector('span.tree-row__title')?.click();
  await waitFor(() => document.body.innerText.includes('欢迎使用 NoteHub'));
  await sleep(900);

  const blocks = [...document.querySelectorAll('.markdown-body pre.hljs')];
  if (blocks.length === 0) {
    return JSON.stringify({ 错误: '预览里没有找到代码块', 预览片段: document.querySelector('.markdown-body')?.innerText?.slice(0, 120) });
  }

  const rustBlock = blocks.find((b) => b.querySelector('code.language-rust'));
  const plainBlock = blocks.find((b) => !b.querySelector('code[class*="language-"]'));

  // 有没有真正的着色（span.hljs-*）
  const tokenClasses = [
    ...new Set(
      [...document.querySelectorAll('.markdown-body pre.hljs span[class^="hljs-"]')].map(
        (s) => s.className,
      ),
    ),
  ];

  const rustHtml = rustBlock?.innerHTML ?? '';

  return JSON.stringify(
    {
      代码块总数: blocks.length,
      带rust语言的块: Boolean(rustBlock),
      rust块里有关键字高亮: /hljs-keyword/.test(rustHtml),
      rust块里有字符串高亮: /hljs-string/.test(rustHtml),
      rust块里有函数名高亮: /hljs-title/.test(rustHtml),
      出现的token类别: tokenClasses.slice(0, 12),
      没标语言的块存在: Boolean(plainBlock),
      没标语言的块里没有高亮span: (plainBlock?.querySelectorAll('span[class^="hljs-"]').length ?? 0) === 0,
      代码块保留了data_src_line: blocks.every(
        (b) => b.getAttribute('data-src-line') !== null,
      ),
      第一个代码块的data_src_line: blocks[0]?.getAttribute('data-src-line'),
    },
    null,
    2,
  );
})()
