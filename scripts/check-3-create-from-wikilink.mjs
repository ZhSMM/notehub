// 验收脚本 3：不存在的双链 → 点「创建」→ 真的建出笔记
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const status = () =>
    document.querySelector('[class*="status"]')?.textContent?.trim() ?? '';
  const waitFor = async (fn, timeout = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };

  // 确保在「欢迎」
  if (!status().includes('欢迎')) {
    const row = [...document.querySelectorAll('.tree-row')].find((r) =>
      r.textContent.includes('欢迎'),
    );
    row?.querySelector('span.tree-row__title')?.click();
    await waitFor(() => status().includes('欢迎'));
  }

  const missing = [...document.querySelectorAll('a.wikilink--missing')][0];
  if (!missing) return JSON.stringify({ 错误: '没有 missing 双链' });
  const title = missing.getAttribute('data-wikilink');
  missing.click();

  // 等提示条里的「创建」按钮
  const createBtn = await waitFor(() =>
    [...document.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === '创建' && b.closest('[class*="toast"]'),
    ),
  );
  if (!createBtn) return JSON.stringify({ 错误: '提示条里没有「创建」按钮' });

  createBtn.click();
  await sleep(1500);

  const treeTitles = [...document.querySelectorAll('span.tree-row__title')].map((e) =>
    e.textContent.trim(),
  );
  const nodeCount = document.querySelector('[class*="status"]')?.textContent?.match(
    /(\d+) 个节点 \/ (\d+) 篇笔记/,
  );

  return JSON.stringify(
    {
      创建的标题: title,
      当前状态栏: status().slice(0, 40),
      树里的节点: treeTitles,
      节点统计: nodeCount ? `${nodeCount[1]} 个节点 / ${nodeCount[2]} 篇笔记` : '未知',
    },
    null,
    2,
  );
})()
