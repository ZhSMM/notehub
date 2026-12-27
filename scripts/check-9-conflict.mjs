// 验收脚本 9：外部修改冲突 —— 弹窗出现 + 三个按钮都在
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const dialog = document.querySelector('.modal--confirm');
  if (!dialog) {
    return JSON.stringify({ 错误: '没有找到冲突对话框' }, null, 2);
  }
  const buttons = [...dialog.querySelectorAll('button')].map((b) => b.textContent.trim());
  return JSON.stringify(
    {
      标题: dialog.querySelector('.modal__title')?.textContent?.trim() ?? '',
      正文: dialog.querySelector('.confirm-dialog__message')?.textContent?.trim().slice(0, 160) ?? '',
      按钮: buttons,
    },
    null,
    2,
  );
})()
