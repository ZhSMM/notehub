// 验收脚本 5：导入 / 导出面板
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

  // 关掉书签浮层
  document.querySelector('[class*="modal"] button, [class*="dialog"] button')?.click();
  await sleep(400);

  const backupBtn = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '导入 / 导出',
  );
  if (!backupBtn) return '找不到「导入 / 导出」按钮';
  backupBtn.click();
  await sleep(800);

  // 面板里的所有条目（按钮 + 说明文字）
  const items = [...document.querySelectorAll('[class*="backup-item"]')].map((el) => ({
    标题: el.querySelector('[class*="label"]')?.textContent?.trim() ?? el.textContent.trim(),
    提示: el.querySelector('[class*="hint"]')?.textContent?.trim() ?? '',
    可用: !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true',
  }));

  const groupTitles = [...document.querySelectorAll('[class*="backup-group"] h3, [class*="backup-group"] [class*="title"]')]
    .map((e) => e.textContent.trim())
    .filter(Boolean);

  return JSON.stringify({ 分组: groupTitles, 条目: items }, null, 2);
})()
