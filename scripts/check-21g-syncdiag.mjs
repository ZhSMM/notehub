/**
 * 验收脚本 G：滚动同步失效诊断。
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  const cm = document.querySelector('.cm-content');
  const view = cm?.cmTile?.view;
  const scroller = document.querySelector('.cm-scroller');
  const preview = document.querySelector('.preview-pane');
  if (!view || !scroller || !preview) return JSON.stringify({ error: '缺容器' });

  // ---- 能不能列出事件监听器（DevTools 专有函数，CDP 里可能可用）----
  try {
    out.getEventListenersAvailable = typeof getEventListeners === 'function';
    if (typeof getEventListeners === 'function') {
      const l1 = getEventListeners(scroller, 'scroll') || [];
      const l2 = getEventListeners(preview, 'scroll') || [];
      out.scrollerScrollListeners = l1.length;
      out.previewScrollListeners = l2.length;
    }
  } catch (e) {
    out.getEventListenersError = String(e);
  }

  // ---- 复位 ----
  scroller.scrollTop = 0;
  preview.scrollTop = 0;
  await sleep(800);
  out.初始_编辑器scrollTop = scroller.scrollTop;
  out.初始_预览scrollTop = preview.scrollTop;

  // ---- 自己挂计数器，看事件到底有没有发生 ----
  let editorEvents = 0;
  let previewEvents = 0;
  const onEditor = () => { editorEvents += 1; };
  const onPreview = () => { previewEvents += 1; };
  scroller.addEventListener('scroll', onEditor, { passive: true });
  preview.addEventListener('scroll', onPreview, { passive: true });

  // ---- 方向一：编辑器滚到 50% ----
  scroller.scrollTop = Math.round(scroller.scrollHeight * 0.5);
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(1500);
  out.方向一 = {
    编辑器scroll事件数: editorEvents,
    预览scroll事件数: previewEvents,
    编辑器scrollTop: scroller.scrollTop,
    预览scrollTop: preview.scrollTop,
  };

  // 编辑器视口顶部的行号（同步算法用的就是它）
  const lb = view.viewportLineBlocks?.[0];
  out.编辑器视口首块 = lb ? { from: lb.from, 行号: view.state.doc.lineAt(lb.from).number } : null;
  out.编辑器总行数 = view.state.doc.lines;

  // 预览块的行号清单
  const blocks = Array.from(preview.querySelectorAll('[data-src-line]'));
  out.预览块行号 = blocks.map((b) => Number(b.getAttribute('data-src-line')));

  // 手工算一遍 findBlockForLine，看命中哪个块、delta 是多少
  const line = out.编辑器视口首块?.行号 ?? 1;
  let best = null;
  for (const b of blocks) {
    const v = Number(b.getAttribute('data-src-line'));
    if (v <= line) best = b;
  }
  if (best) {
    out.命中块 = {
      行号: best.getAttribute('data-src-line'),
      文本: best.textContent?.slice(0, 24),
      块top: Math.round(best.getBoundingClientRect().top),
      预览top: Math.round(preview.getBoundingClientRect().top),
      delta: Math.round(best.getBoundingClientRect().top - preview.getBoundingClientRect().top),
    };
  }

  scroller.removeEventListener('scroll', onEditor);
  preview.removeEventListener('scroll', onPreview);
  return JSON.stringify(out, null, 2);
})()
