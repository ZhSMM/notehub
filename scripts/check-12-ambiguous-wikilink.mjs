// 验收脚本 12：同名双链的歧义提示
//
// 【要验什么】
//   测试库里 甲/读书笔记.md 和 乙/读书笔记.md 标题完全一样。
//   点 [[读书笔记]] 时：
//     1. 必须跳到**某一篇**读书笔记（不能报错、不能什么都不发生）；
//     2. 必须弹出提示"存在多个同名笔记，已跳转到最近更新的那个"。
//
// 【为什么这条重要】
//   双链存的是标题而不是 uid，标题撞车时如果悄悄挑一篇不吭声，
//   用户会以为"链接指的就是我以为的那篇"，点进去发现内容不对，
//   排查起来非常费劲。所以必须提示。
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

  // 先回到「欢迎」这篇（它的正文里就有 [[读书笔记]]）
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('欢迎'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到「欢迎」' });
  row.querySelector('span.tree-row__title')?.click();
  await waitFor(() => status().includes('欢迎'));
  await sleep(700);

  // 预览区里的 [[读书笔记]]
  const anchor = document.querySelector('a[data-wikilink="读书笔记"]');
  if (!anchor) {
    return JSON.stringify({
      错误: '预览里找不到 [[读书笔记]] 链接',
      预览里所有双链: [...document.querySelectorAll('a[data-wikilink]')].map(
        (a) => a.getAttribute('data-wikilink'),
      ),
    });
  }

  const 渲染类名 = anchor.className;
  anchor.click();

  // 等提示条出现
  const toast = await waitFor(() => {
    const t = [...document.querySelectorAll('.toast__message')].find((m) =>
      m.textContent.includes('同名'),
    );
    return t?.textContent?.trim() ?? null;
  });

  // 等跳转完成
  await waitFor(() => status().includes('读书笔记'));
  await sleep(400);

  return JSON.stringify(
    {
      双链渲染类名: 渲染类名,
      跳到了哪篇: status().slice(0, 40),
      提示条: toast ?? '（没有出现同名提示）',
      有同名提示: Boolean(toast && toast.includes('同名')),
      当前编辑器正文开头:
        document.querySelector('.cm-content')?.innerText?.slice(0, 40) ?? '',
    },
    null,
    2,
  );
})()
