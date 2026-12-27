/**
 * 验收脚本 F2：滚动同步（修正读数时机）+ 找出真正的预览滚动容器。
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- 预览相关的元素 ----
  out.previewEls = Array.from(document.querySelectorAll('[class*="preview"]')).map((el) => ({
    cls: el.className,
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    可滚动: el.scrollHeight > el.clientHeight,
  }));

  // ---- 工具栏上的"同步"开关状态 ----
  const syncBtn = Array.from(document.querySelectorAll('button')).find((b) =>
    (b.textContent || '').trim() === '同步' || b.getAttribute('title')?.includes('同步'),
  );
  out.syncButton = syncBtn
    ? {
        text: (syncBtn.textContent || '').trim(),
        title: syncBtn.getAttribute('title'),
        className: syncBtn.className,
        ariaPressed: syncBtn.getAttribute('aria-pressed'),
      }
    : null;

  const scroller = document.querySelector('.cm-scroller');
  // 真正的预览滚动容器：挑可滚动且带 data-src-line 子元素的那个
  const preview =
    Array.from(document.querySelectorAll('[class*="preview"]')).find(
      (el) => el.scrollHeight > el.clientHeight && el.querySelector('[data-src-line]'),
    ) ?? document.querySelector('.preview-pane');
  out.previewClass = preview?.className;

  if (!scroller || !preview) return JSON.stringify({ error: '缺容器' });

  // ---- 方向一：编辑器 → 预览 ----
  scroller.scrollTop = 0;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const previewAtTop = preview.scrollTop;

  scroller.scrollTop = scroller.scrollHeight * 0.5;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const previewAfterEditorScroll = preview.scrollTop;
  out.方向一_编辑器带动预览 = {
    预览在顶部时: previewAtTop,
    编辑器滚到一半后: previewAfterEditorScroll,
    生效: previewAfterEditorScroll > previewAtTop + 10,
  };

  // ---- 方向二：预览 → 编辑器 ----
  preview.scrollTop = 0;
  preview.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const editorAfterPreviewTop = scroller.scrollTop;

  preview.scrollTop = preview.scrollHeight * 0.5;
  preview.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(900);
  const editorAfterPreviewScroll = scroller.scrollTop;
  out.方向二_预览带动编辑器 = {
    预览回顶后: editorAfterPreviewTop,
    预览滚到一半后: editorAfterPreviewScroll,
    生效: editorAfterPreviewScroll > editorAfterPreviewTop + 10,
  };

  out.VERDICT_双向同步 =
    out.方向一_编辑器带动预览.生效 && out.方向二_预览带动编辑器.生效;
  return JSON.stringify(out, null, 2);
})()
