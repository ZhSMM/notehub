// 验收脚本 7：同步开关 —— 关掉之后应该不再联动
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

  const scroller = document.querySelector('.cm-scroller');
  const preview = document.querySelector('[class*="preview"]');
  if (!scroller || !preview) return JSON.stringify({ 错误: '找不到滚动容器' });

  const syncBtn = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '同步',
  );
  if (!syncBtn) return JSON.stringify({ 错误: '找不到同步按钮' });

  // 先把两边都归零
  scroller.scrollTop = 0;
  preview.scrollTop = 0;
  await sleep(400);

  // 关掉同步
  const before = syncBtn.className;
  syncBtn.click();
  await sleep(600);
  const after = syncBtn.className;

  // 现在滚编辑器，预览不该动
  const previewBefore = preview.scrollTop;
  scroller.scrollTop = scroller.scrollHeight * 0.5;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(1000);
  const previewAfter = preview.scrollTop;

  // 再打开同步
  syncBtn.click();
  await sleep(600);

  // 滚编辑器，预览应该动
  const previewBefore2 = preview.scrollTop;
  scroller.scrollTop = scroller.scrollHeight * 0.3;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(1000);
  const previewAfter2 = preview.scrollTop;

  return JSON.stringify(
    {
      关掉时按钮样式变化: before !== after,
      关掉后: { 预览前: previewBefore, 预览后: previewAfter, 联动: previewAfter !== previewBefore },
      打开后: { 预览前: previewBefore2, 预览后: previewAfter2, 联动: previewAfter2 !== previewBefore2 },
    },
    null,
    2,
  );
})()
