// 验收脚本 2（重做）：不存在的双链 → 提示条（带"创建"按钮）
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const status = () =>
    document.querySelector('[class*="status"]')?.textContent?.trim() ?? '';

  /** 等某个条件成立，最多等 timeout 毫秒 */
  const waitFor = async (fn, timeout = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (fn()) return true;
      await sleep(120);
    }
    return false;
  };

  // 确保在「欢迎」这篇笔记上
  const welcomeRow = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('欢迎'),
  );
  if (welcomeRow && !status().includes('欢迎')) {
    welcomeRow.querySelector('span.tree-row__title')?.click();
    await waitFor(() => status().includes('欢迎'));
  }

  const missing = [...document.querySelectorAll('a.wikilink--missing')][0];
  if (!missing) {
    return JSON.stringify({ 错误: '页面上没有 missing 双链', 状态栏: status() }, null, 2);
  }
  const missingTitle = missing.getAttribute('data-wikilink');
  missing.click();

  // 等提示条出现
  const appeared = await waitFor(() => document.querySelectorAll('[class*="toast"]').length > 0);
  await sleep(400);

  const toasts = [...document.querySelectorAll('[class*="toast"]')].map((t) => ({
    全文: t.textContent.trim(),
    按钮: [...t.querySelectorAll('button')].map((b) => b.textContent.trim()),
  }));

  return JSON.stringify({ 点击的标题: missingTitle, 提示条出现: appeared, 提示条: toasts }, null, 2);
})()
