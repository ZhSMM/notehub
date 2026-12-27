// 验收脚本 6：编辑器 ↔ 预览 双向滚动同步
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

  // 关掉可能开着的浮层
  document.querySelector('[class*="modal"] button, [class*="dialog"] button')?.click();
  await sleep(300);

  // 打开长笔记
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('长笔记'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到「长笔记」这一行' });
  row.querySelector('span.tree-row__title')?.click();
  await waitFor(() => document.body.innerText.includes('第一段'));
  await sleep(600);

  // 找到编辑器的滚动容器和预览的滚动容器
  const scroller = document.querySelector('.cm-scroller');
  const preview = document.querySelector('[class*="preview"]');
  if (!scroller || !preview) {
    return JSON.stringify({ 错误: '找不到滚动容器', 有编辑器: !!scroller, 有预览: !!preview });
  }

  const previewScrollable = preview.scrollHeight > preview.clientHeight;
  const editorScrollable = scroller.scrollHeight > scroller.clientHeight;

  // ---- 方向一：编辑器 → 预览 ----
  const previewBefore = preview.scrollTop;
  scroller.scrollTop = scroller.scrollHeight * 0.5;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const previewAfter = preview.scrollTop;

  // ---- 方向二：预览 → 编辑器 ----
  const editorBefore = scroller.scrollTop;
  preview.scrollTop = 0;
  preview.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const editorAfter = scroller.scrollTop;

  return JSON.stringify(
    {
      编辑器可滚动: editorScrollable,
      预览可滚动: previewScrollable,
      方向一_编辑器带动预览: {
        预览滚动前: previewBefore,
        预览滚动后: previewAfter,
        生效: previewAfter > previewBefore,
      },
      方向二_预览带动编辑器: {
        编辑器滚动前: editorBefore,
        编辑器滚动后: editorAfter,
        生效: editorAfter < editorBefore,
      },
      预览里的块数: document.querySelectorAll('[data-src-line]').length,
    },
    null,
    2,
  );
})()
