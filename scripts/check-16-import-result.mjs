// 验收脚本 16：导入完成后的界面状态
//
// 【要验什么】
//   1. 提示条说了"导入 N 个文件"；
//   2. 目录树里真的多出了那篇"待导入的笔记"。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const toasts = [...document.querySelectorAll('.toast__message')].map((m) =>
    m.textContent.trim(),
  );

  const treeRows = [...document.querySelectorAll('.tree-row')].map((r) =>
    r.textContent.trim().slice(0, 30),
  );

  return JSON.stringify(
    {
      提示条: toasts,
      有导入成功提示: toasts.some((t) => t.includes('导入')),
      树里的行: treeRows,
      树里有导入的笔记: treeRows.some((r) => r.includes('待导入的笔记')),
    },
    null,
    2,
  );
})()
