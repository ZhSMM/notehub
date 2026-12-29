/**
 * 验收脚本 O：粘贴 / 拖拽插入图片。
 *
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【怎么模拟"粘贴"】
 *   CDP 没有直接"粘贴一张图"的能力（剪贴板是系统级的）。
 *   但 `DragEvent` 的构造函数**允许传入 dataTransfer**，
 *   而 `DataTransfer` 可以直接塞进一个 `File`。
 *   所以我们构造一个"拖进来一张图"的事件丢给编辑器——
 *   走的是和粘贴**完全相同**的那段代码（`imageDrop.ts` 里的 `insertImages`）。
 *
 * 【图片字节从哪来】
 *   直接内联一张 8x8 的 PNG（base64）。
 *   原本想从 `nhasset://` 协议里 fetch 一张，顺便验证协议能读到字节——
 *   但 `fetch` 是跨源请求，协议没有放开 CORS，会被浏览器拦掉。
 *   （`<img src>` 不需要 CORS，所以图片**显示**是正常的；
 *     这也说明协议默认是收紧的：页面里的 JS 随便读不了库里的文件。）
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- 打开「内容能力验收」----
  const row = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').trim() === '内容能力验收',
  );
  if (!row) return JSON.stringify({ error: '找不到「内容能力验收」' });
  (row.querySelector('.tree-row__title') || row).click();
  await sleep(1500);

  const cm = document.querySelector('.cm-content');
  const view = cm?.cmTile?.view;
  if (!view) return JSON.stringify({ error: '拿不到 CodeMirror 视图' });

  // ---- 记下插入前的正文 ----
  const before = view.state.doc.toString();
  out.插入前正文长度 = before.length;

  // ---- 构造一个 File（内联的 8x8 PNG）----
  const PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAiUlEQVR42m3JoQ0DMQwAwB/nByj8DbJBmaE38AZhQVWIoWViaJlERlYWq9TQSsfuup/3X9f9vF9YDRegE9pAUeTEzy+oGi0gJ7JBosRJJ3q1vqA7dRtdtHP2E7PaXDCdpo0pOjnnCa2mC9RJbaiocuqJqBYLwilshGhwxoldbS/YTtvGFt2c+/MFVcdfW4uw76oAAAAASUVORK5CYII=';
  const binary = atob(PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const file = new File([bytes], '粘贴测试.png', { type: 'image/png' });
  out.构造的文件字节数 = file.size;

  // ---- 把光标放到文档末尾 ----
  const end = view.state.doc.length;
  view.focus();
  view.dispatch({ selection: { anchor: end, head: end } });
  await sleep(100);

  // ---- 构造 drop 事件 ----
  const dt = new DataTransfer();
  dt.items.add(file);
  const rect = cm.getBoundingClientRect();
  const event = new DragEvent('drop', {
    dataTransfer: dt,
    clientX: rect.left + 40,
    clientY: rect.top + 40,
    bubbles: true,
    cancelable: true,
  });
  cm.dispatchEvent(event);
  out.事件被阻止 = event.defaultPrevented;

  // ---- 等它存盘 + 插入 ----
  await sleep(3000);

  const after = view.state.doc.toString();
  out.插入后正文长度 = after.length;
  out.新增内容 = after.slice(before.length);
  out.VERDICT_插入了Markdown引用 = /!\[\]\(assets\/[^)]+\.png\)/.test(after);

  // ---- 预览里应该多了一张图 ----
  const imgs = Array.from(document.querySelectorAll('.markdown-body img'));
  out.预览图片数 = imgs.length;
  out.预览图片都加载成功 = imgs.every((i) => i.complete && i.naturalWidth > 0);

  // ---- 状态栏 ----
  out.状态栏 = document.querySelector('.status-bar')?.textContent || '';
  out.提示 = Array.from(document.querySelectorAll('[class*="toast"]'))
    .map((t) => (t.textContent || '').trim())
    .filter(Boolean);

  return JSON.stringify(out, null, 2);
})()
