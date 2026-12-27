// 验收脚本 4：书签 —— 加星 → 落盘 → 书签面板列出
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };

  // 1. 找「Tauri 架构」那一行的 ☆ 按钮（hover 才显示，但 DOM 里一直在）
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('Tauri 架构'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到 Tauri 架构 这一行' });

  const starBtn = row.querySelector('button');
  const starInfo = {
    有按钮: !!starBtn,
    ariaLabel: starBtn?.getAttribute('aria-label') ?? null,
    title: starBtn?.getAttribute('title') ?? null,
    className: starBtn?.className ?? null,
  };

  // 2. 点它
  starBtn?.click();
  await sleep(1200);

  // 3. 打开「书签」面板
  const bookmarkBtn = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '书签',
  );
  bookmarkBtn?.click();
  await sleep(900);

  // 4. 面板里应该列出被收藏的节点
  const panel = document.querySelector('[class*="starred"], [class*="modal"], [class*="panel"]');
  const panelText = panel?.textContent?.trim() ?? '(没找到面板)';

  return JSON.stringify({ 星标按钮: starInfo, 面板文本: panelText.slice(0, 300) }, null, 2);
})()
