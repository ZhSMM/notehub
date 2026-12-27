// 验收脚本 11：点「重新载入」→ 编辑器应该换成磁盘上的内容
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const dialog = document.querySelector('.modal--confirm');
  if (!dialog) return JSON.stringify({ 错误: '对话框已经不在了' });

  // 记下点之前的编辑器内容
  const editor = document.querySelector('.cm-content');
  const before = editor?.innerText ?? '';
  const status = () =>
    document.querySelector('[class*="status"]')?.textContent?.trim() ?? '';

  // 点「重新载入」
  const btn = [...dialog.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '重新载入',
  );
  if (!btn) return JSON.stringify({ 错误: '没有「重新载入」按钮' });
  btn.click();
  await sleep(1200);

  const after = document.querySelector('.cm-content')?.innerText ?? '';

  return JSON.stringify(
    {
      点之前编辑器里有改字: before.includes('改'),
      点之后编辑器里有改字: after.includes('改改改改改改改改改改'),
      点之后含外部追加的那句: after.includes('这是一行来自外部编辑器的改动'),
      对话框已关闭: !document.querySelector('.modal--confirm'),
      状态栏: status().slice(0, 40),
    },
    null,
    2,
  );
})()
