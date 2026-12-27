// 验收脚本 15（准备）：打开「导入 / 导出」面板并点某个入口
//
// 【为什么单独一个脚本】
//   点完「导出」按钮后，Windows 的**原生**文件对话框会弹出来。
//   那个对话框不在 WebView 里，CDP 点不到它，
//   所以只能由 PowerShell 那边用 UI Automation 去填路径、点按钮。
//   本脚本只负责"把原生对话框叫出来"，然后立刻返回（不能 await，否则会等对话框关闭）。
//
// 用法：
//   node scripts/cdp.mjs eval-file scripts/check-15-open-backup.mjs
//   参数（改脚本顶部）决定点哪个入口：export-vault / export-note / import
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

  const MODE = 'export-vault'; // export-vault | export-note | import

  // 打开「导入 / 导出」面板
  const openBtn = [...document.querySelectorAll('button')].find((b) =>
    b.textContent.trim() === '导入 / 导出',
  );
  if (!openBtn) return JSON.stringify({ 错误: '找不到「导入 / 导出」按钮' });
  openBtn.click();
  await sleep(500);

  const labels = {
    'export-vault': '整个笔记库（.zip）',
    'export-note': '当前笔记（.md）',
    import: '导入文件',
  };
  const want = labels[MODE];

  const item = [...document.querySelectorAll('button')].find((b) =>
    b.textContent.includes(want),
  );
  if (!item) {
    return JSON.stringify({
      错误: `找不到「${want}」这个入口`,
      面板里的入口: [...document.querySelectorAll('.backup-item')].map((b) =>
        b.textContent.trim().slice(0, 24),
      ),
    });
  }
  if (item.disabled) {
    return JSON.stringify({ 错误: `「${want}」是禁用的（前置条件没满足）` });
  }

  // 先确保有一篇打开着的笔记（"导出当前笔记"需要它）
  if (MODE === 'export-note') {
    const row = [...document.querySelectorAll('.tree-row')].find((r) =>
      r.textContent.includes('欢迎'),
    );
    if (row) {
      row.querySelector('span.tree-row__title')?.click();
      await waitFor(() => document.body.innerText.includes('欢迎使用 NoteHub'));
      await sleep(500);
    }
  }

  // 点下去之后**不要 await**——原生对话框会一直阻塞到用户选完为止
  item.click();
  await sleep(300);

  return JSON.stringify({ 已点击: want, 原生对话框应该已弹出: true });
})()
