/**
 * 验收脚本 K：在 CodeMirror 里找出"当前真正可见的第一行"的可靠取法。
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【真值】DOM 上第一个"底边还在滚动容器可视区里"的 .cm-line。
 * 【要试的几种 API】看哪一种和真值一致。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  const cm = document.querySelector('.cm-content');
  const view = cm.cmTile.view;
  const scroller = document.querySelector('.cm-scroller');
  const contentRect = view.contentDOM.getBoundingClientRect();

  /** DOM 真值 */
  const truth = () => {
    const top = scroller.getBoundingClientRect().top;
    const lines = Array.from(scroller.querySelectorAll('.cm-line'));
    for (let i = 0; i < lines.length; i += 1) {
      const r = lines[i].getBoundingClientRect();
      if (r.bottom > top + 1) {
        return { DOM序号: i, 文本: lines[i].textContent.slice(0, 20) };
      }
    }
    return null;
  };

  scroller.scrollTop = Math.round(scroller.scrollHeight * 0.5);
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(1200);

  out.真值 = truth();
  out.scrollTop = Math.round(scroller.scrollTop);
  out.contentRect = { left: Math.round(contentRect.left), top: Math.round(contentRect.top) };

  // 候选 1：lineBlockAtHeight
  try {
    const lb = view.lineBlockAtHeight(scroller.scrollTop);
    out.候选1_lineBlockAtHeight = lb
      ? { from: lb.from, 行号: view.state.doc.lineAt(lb.from).number, 文本: view.state.doc.lineAt(lb.from).text.slice(0, 20) }
      : null;
  } catch (e) {
    out.候选1_错误 = String(e);
  }

  // 候选 2：elementAtHeight
  try {
    const el = view.elementAtHeight(scroller.scrollTop);
    out.候选2_elementAtHeight = el
      ? { tag: el.tagName, cls: typeof el.className === 'string' ? el.className : '', 文本: (el.textContent || '').slice(0, 20) }
      : null;
  } catch (e) {
    out.候选2_错误 = String(e);
  }

  // 候选 3：posAtCoords（坐标相对 contentDOM 左上角）
  try {
    const pos = view.posAtCoords({
      x: contentRect.left + 2,
      y: contentRect.top + scroller.scrollTop + 2,
    });
    out.候选3_posAtCoords = pos === null || pos === undefined
      ? null
      : { pos, 行号: view.state.doc.lineAt(pos).number, 文本: view.state.doc.lineAt(pos).text.slice(0, 20) };
  } catch (e) {
    out.候选3_错误 = String(e);
  }

  // 候选 4：把 DOM 里第一个可见 .cm-line 换算成文档位置
  try {
    const top = scroller.getBoundingClientRect().top;
    const lineEl = Array.from(scroller.querySelectorAll('.cm-line')).find(
      (el) => el.getBoundingClientRect().bottom > top + 1,
    );
    if (lineEl) {
      const r = lineEl.getBoundingClientRect();
      const pos = view.posAtCoords({
        x: contentRect.left + 2,
        y: contentRect.top + (r.top - contentRect.top) + 1,
      });
      out.候选4_DOM行换算 = pos == null
        ? null
        : { pos, 行号: view.state.doc.lineAt(pos).number, 文本: view.state.doc.lineAt(pos).text.slice(0, 20) };
    }
  } catch (e) {
    out.候选4_错误 = String(e);
  }

  return JSON.stringify(out, null, 2);
})()
