/**
 * 验收脚本 B：打开「验收笔记」，检查
 *   B1 编辑器里没有 front-matter
 *   B2 属性行显示了标题 / 标签
 *   B3 能不能拿到 CodeMirror 视图对象（用于后面读光标位置）
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const out = {};

  // ---- 打开笔记：点树里的「验收笔记」 ----
  const rows = Array.from(document.querySelectorAll('.tree-row'));
  const target = rows.find((r) => (r.querySelector('.tree-row__title')?.textContent || '').trim() === '验收笔记');
  out.foundRow = !!target;
  if (!target) return JSON.stringify(out);
  (target.querySelector('.tree-row__title') || target).click();
  await sleep(900);

  // ---- B1：编辑器内容 ----
  const cm = document.querySelector('.cm-content');
  const text = cm ? cm.textContent : '';
  out.editorText = text;
  out.startsWithDelimiter = text.trimStart().startsWith('---');
  out.containsFrontMatterField = /custom_field|aliases|created:|updated:/.test(text);
  out.lineCount = document.querySelectorAll('.cm-line').length;

  // ---- B2：属性行 ----
  out.metaBarPresent = !!document.querySelector('.meta-bar');
  out.metaInputs = Array.from(document.querySelectorAll('.meta-bar__input')).map((i) => ({
    label: i.getAttribute('aria-label'),
    value: i.value,
  }));

  // ---- B3：能不能拿到 CodeMirror 的视图对象 ----
  let probe = 'none';
  if (cm) {
    const cView = cm.cmView;
    if (cView && cView.view) {
      probe = 'cm.cmView.view';
    } else if (document.querySelector('.cm-editor')?.cmView?.view) {
      probe = '.cm-editor.cmView.view';
    } else {
      probe = 'not-found';
    }
  }
  out.cmProbe = probe;
  if (probe !== 'not-found') {
    const view = probe === 'cm.cmView.view'
      ? cm.cmView.view
      : document.querySelector('.cm-editor').cmView.view;
    out.cmDoc = view.state.doc.toString();
    out.cmSel = JSON.parse(JSON.stringify(view.state.selection.main));
  }

  // 预览侧渲染的 HTML（确认前端没有二次剥 front-matter）
  out.previewHtml = (document.querySelector('.preview-pane')?.innerHTML || '').slice(0, 400);

  return JSON.stringify(out, null, 2);
})()
