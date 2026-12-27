/**
 * 验收脚本 E2：属性行（NoteMetaBar）改标题 / 改标签。
 *
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【为什么要 focus 再 blur】
 *   React 的 onBlur 只在元素**曾经获得过焦点**时才会触发。
 *   如果只改 value 而不 focus，`blur()` 是个空操作，提交根本不会发生。
 *
 * 【为什么要用"原生 setter + input 事件"】
 *   React 的受控输入框会劫持 value 的 setter，直接 `input.value = 'x'`
 *   不会触发 onChange。必须拿原型上真正的 setter 去写，再派发 input 事件。
 *   这不是绕过 React，而是模拟浏览器真实的输入行为。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  const q = (label) => document.querySelector(`.meta-bar__input[aria-label="${label}"]`);
  const titleInput = q('笔记标题');
  const tagsInput = q('笔记标签');
  if (!titleInput || !tagsInput) {
    return JSON.stringify({ error: '没找到属性行输入框' });
  }

  /** 用 React 认可的方式写值 */
  const setReactValue = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  out.titleBefore = titleInput.value;
  out.tagsBefore = tagsInput.value;

  // ---- 第一步：只改标题，提交 ----
  titleInput.focus();
  setReactValue(titleInput, '验收笔记（改过标题）');
  await sleep(120);
  // 焦点移到标签框 → 触发标题框的 onBlur → 提交
  tagsInput.focus();
  await sleep(1200);
  out.titleAfterCommit = q('笔记标题')?.value;
  out.toast = Array.from(document.querySelectorAll('.toast, [class*="toast"]'))
    .map((t) => (t.textContent || '').trim())
    .filter(Boolean);

  // ---- 第二步：只改标签（标题保持不动），提交 ----
  setReactValue(tagsInput, '验收, 元数据, 新标签');
  await sleep(120);
  tagsInput.blur();
  await sleep(1200);
  out.tagsAfterCommit = q('笔记标签')?.value;

  // ---- 树上的标题 / 标签 ----
  const row = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').includes('验收笔记'),
  );
  out.treeTitle = row?.querySelector('.tree-row__title')?.textContent || '';
  out.treeTags = row?.querySelector('.tree-row__tags')?.textContent || '';

  out.VERDICT_titleSaved = out.treeTitle.includes('改过标题');
  out.VERDICT_tagsSaved = out.treeTags.includes('新标签');
  return JSON.stringify(out, null, 2);
})()
