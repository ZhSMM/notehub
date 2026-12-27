// 验收脚本 10（准备）：打开一篇笔记并把焦点放进编辑器
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(150);
    }
    return null;
  };

  const status = () =>
    document.querySelector('[class*="status"]')?.textContent?.trim() ?? '';

  // 点树上的「欢迎」
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('欢迎'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到「欢迎」' });
  row.querySelector('span.tree-row__title')?.click();
  await waitFor(() => status().includes('欢迎'));
  await sleep(800);

  // 把光标放到编辑器正文里（CodeMirror 的 contenteditable）
  const content = document.querySelector('.cm-content');
  if (!content) return JSON.stringify({ 错误: '找不到编辑器' });
  content.focus();
  // 光标移到文档末尾，这样输入会追加而不是插到开头
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(content);
  range.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(range);

  return JSON.stringify({ 状态栏: status().slice(0, 30), 编辑器已聚焦: document.activeElement === content }, null, 2);
})()
