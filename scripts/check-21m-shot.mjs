/**
 * 验收脚本 M：截一张"编辑器只显示正文 + 属性行"的界面图。
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【怎么截到属性行】
 *   属性行在编辑器顶部（`.meta-bar`），截图前先把窗口切到分屏模式、
 *   打开一篇有 front-matter 的笔记，让画面里同时能看到：
 *   目录树（带标签）、属性行（标题 + 标签）、只含正文的编辑器、预览。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // 切到分屏
  const splitBtn = Array.from(document.querySelectorAll('.toolbar__button')).find(
    (b) => (b.textContent || '').trim() === '分屏',
  );
  if (splitBtn && !document.querySelector('.panes--split')) {
    splitBtn.click();
    await sleep(600);
  }

  // 打开「验收笔记」
  const row = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').includes('验收笔记'),
  );
  if (row) {
    (row.querySelector('.tree-row__title') || row).click();
    await sleep(1200);
  }

  out.标题输入框 = document.querySelector('.meta-bar__input[aria-label="笔记标题"]')?.value;
  out.标签输入框 = document.querySelector('.meta-bar__input[aria-label="笔记标签"]')?.value;
  out.编辑器首行 = document.querySelector('.cm-line')?.textContent;
  out.编辑器含frontmatter = /^---/.test(
    (document.querySelector('.cm-content')?.textContent || '').trimStart(),
  );
  return JSON.stringify(out, null, 2);
})()
