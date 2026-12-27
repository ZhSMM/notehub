// 验收脚本 13：点「保留我的（覆盖磁盘）」→ 我的版本应该被写回磁盘
//
// 【要验什么】
//   1. 对话框关闭；
//   2. 状态栏回到「已保存」（说明真的走了一次 save）；
//   3. 编辑器里用户打的字还在（这是"我的版本"，不能被清掉）。
//
//   磁盘上的最终内容由 run-conflict-scenario.ps1 在 CDP 之外读文件核对。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const dialog = document.querySelector('.modal--confirm');
  if (!dialog) return JSON.stringify({ 错误: '对话框已经不在了' });

  const status = () =>
    document.querySelector('[class*="status"]')?.textContent?.trim() ?? '';

  const btn = [...dialog.querySelectorAll('button')].find((b) =>
    b.textContent.includes('保留我的'),
  );
  if (!btn) return JSON.stringify({ 错误: '没有「保留我的」按钮' });

  const before = document.querySelector('.cm-content')?.innerText ?? '';
  btn.click();
  await sleep(1500);

  const after = document.querySelector('.cm-content')?.innerText ?? '';

  return JSON.stringify(
    {
      对话框已关闭: !document.querySelector('.modal--confirm'),
      状态栏: status().slice(0, 40),
      我的改动还在: before.includes('改') && after.includes('改'),
      编辑器里不含外部那句: !after.includes('这是一行来自外部编辑器的改动'),
    },
    null,
    2,
  );
})()
