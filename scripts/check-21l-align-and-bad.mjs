/**
 * 验收脚本 L：两件事
 *   L1 滚动同步时两边行号对齐（用**真正可见**的首行，不是 CM 的 viewport）
 *   L2 坏 YAML 的 front-matter 保存后**原文照抄**，不被重建
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  const view = () => document.querySelector('.cm-content').cmTile.view;
  const scroller = () => document.querySelector('.cm-scroller');
  const preview = () => document.querySelector('.preview-pane');

  /** 编辑器当前真正可见的第一行（用 lineBlockAtHeight，和同步算法同一个取法） */
  const editorVisibleLine = () => {
    const v = view();
    const block = v.lineBlockAtHeight(v.scrollDOM.scrollTop);
    return block ? v.state.doc.lineAt(block.from).number : 1;
  };

  /** 预览视口顶部的块的 data-src-line */
  const previewTopLine = () => {
    const p = preview();
    const top = p.getBoundingClientRect().top;
    const blocks = Array.from(p.querySelectorAll('[data-src-line]'));
    const hit = blocks.find((b) => b.getBoundingClientRect().bottom > top + 1) ?? blocks[0];
    return hit ? Number(hit.getAttribute('data-src-line')) : -1;
  };

  // ================= L1 行号对齐 =================
  const row = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').trim() === '长笔记',
  );
  if (!row) return JSON.stringify({ error: '找不到「长笔记」' });
  (row.querySelector('.tree-row__title') || row).click();
  await sleep(1500);

  out.L1 = { 编辑器行数: view().state.doc.lines, 编辑器含frontmatter: /^---/.test(view().state.doc.toString().trimStart()) };

  // 把编辑器滚到 50%，等同步完成
  scroller().scrollTop = Math.round(scroller().scrollHeight * 0.5);
  scroller().dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(1500);

  const editorLine = editorVisibleLine();
  const previewLine = previewTopLine();
  out.L1.编辑器可见首行 = editorLine;
  out.L1.预览顶部块行号 = previewLine;
  out.L1.行号差 = Math.abs(editorLine - previewLine);
  out.L1.VERDICT_行号对齐 = out.L1.行号差 <= 3;

  // ================= L2 坏 YAML 原文照抄 =================
  const badRow = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').trim() === '坏元数据',
  );
  if (!badRow) return JSON.stringify({ ...out, error: '找不到「坏元数据」' });
  (badRow.querySelector('.tree-row__title') || badRow).click();
  await sleep(1500);

  out.L2 = {
    编辑器内容: view().state.doc.toString(),
    编辑器不含frontmatter: !/^---/.test(view().state.doc.toString().trimStart()),
  };

  // 在正文末尾插一个字，触发自动保存
  const v2 = view();
  const end = v2.state.doc.length;
  v2.focus();
  v2.dispatch({ selection: { anchor: end, head: end } });
  await sleep(80);
  document.querySelector('.cm-content').focus();
  document.execCommand('insertText', false, '（改过）');
  await sleep(2500);
  out.L2.状态栏 = document.querySelector('.status-bar')?.textContent || '';

  return JSON.stringify(out, null, 2);
})()
