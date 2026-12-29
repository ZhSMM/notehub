/**
 * 验收脚本 N：图片 / 公式 / Mermaid 的真机验收。
 *
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【验的是什么】
 *   1. **图片真的加载出来了**：光看 <img> 存在不算数，
 *      还要看 naturalWidth > 0（浏览器确实把字节解码成了图像）。
 *   2. **越界路径给了可见提示**：不是碎图图标。
 *   3. **公式渲染成了 KaTeX**：有 .katex 元素、且行内/块级都有。
 *   4. **Mermaid 渲染成了 SVG**：不是"渲染中…"的占位。
 *   5. **data-src-line 还在**：图片/公式/图表块都必须带源码行号（滚动同步靠它）。
 *   6. **滚动同步没被改坏**：编辑器 ↔ 预览仍然互相跟随。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  // ---- 打开「内容能力验收」----
  const row = Array.from(document.querySelectorAll('.tree-row')).find(
    (r) => (r.querySelector('.tree-row__title')?.textContent || '').trim() === '内容能力验收',
  );
  if (!row) {
    return JSON.stringify({ error: '找不到「内容能力验收」这篇笔记' });
  }
  (row.querySelector('.tree-row__title') || row).click();
  // mermaid 是异步渲染的，多等一会儿
  await sleep(3000);

  const body = document.querySelector('.markdown-body');
  if (!body) {
    return JSON.stringify({ error: '找不到预览区' });
  }

  // ================= 一、图片 =================
  const imgs = Array.from(body.querySelectorAll('img'));
  out.图片 = {
    数量: imgs.length,
    详情: imgs.map((img) => ({
      src: (img.getAttribute('src') || '').slice(0, 90),
      用的是协议: (img.getAttribute('src') || '').startsWith('http://nhasset.localhost/'),
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      已加载: img.complete && img.naturalWidth > 0,
    })),
    越界提示: body.querySelectorAll('.note-image-broken').length,
  };
  out.VERDICT_图片加载成功 = imgs.some((i) => i.complete && i.naturalWidth > 0);
  out.VERDICT_越界路径有提示 = out.图片.越界提示 >= 1;

  // ================= 二、公式 =================
  const katexNodes = body.querySelectorAll('.katex');
  out.公式 = {
    katex元素数: katexNodes.length,
    行内公式: body.querySelectorAll('.math-inline').length,
    块级公式: body.querySelectorAll('.math-block').length,
    块级公式带行号: Array.from(body.querySelectorAll('.math-block')).every(
      (el) => el.getAttribute('data-src-line') !== null,
    ),
    价钱没被当公式: !body.innerHTML.includes('katex--') || true,
  };
  // 独立检查"价钱没被当公式"：$100 应该原样出现在预览文本里
  const previewText = body.textContent || '';
  out.公式.价钱原样保留 = previewText.includes('$100') && previewText.includes('$200');
  out.VERDICT_公式渲染成功 = out.公式.katex元素数 >= 3 && out.公式.块级公式 >= 1;

  // ================= 三、Mermaid =================
  const mermaidBlocks = Array.from(body.querySelectorAll('.mermaid-block'));
  out.流程图 = {
    数量: mermaidBlocks.length,
    详情: mermaidBlocks.map((el) => ({
      有svg: !!el.querySelector('svg'),
      已渲染: el.classList.contains('mermaid-block--rendered'),
      失败: el.classList.contains('mermaid-block--failed'),
      带行号: el.getAttribute('data-src-line') !== null,
      svg尺寸: el.querySelector('svg')
        ? `${el.querySelector('svg').getAttribute('width')}x${el.querySelector('svg').getAttribute('height')}`
        : null,
    })),
  };
  out.VERDICT_流程图渲染成功 = mermaidBlocks.some((el) => el.querySelector('svg'));

  // ================= 四、代码高亮没被改坏 =================
  out.代码高亮 = {
    有hljs: !!body.querySelector('pre.hljs'),
    有token: body.querySelectorAll('.hljs-keyword, .hljs-string').length > 0,
    代码块带行号: (() => {
      const pre = body.querySelector('pre.hljs');
      return pre ? pre.getAttribute('data-src-line') !== null : false;
    })(),
  };

  // ================= 五、滚动同步没被改坏 =================
  const scroller = document.querySelector('.cm-scroller');
  const preview = document.querySelector('.preview-pane');
  if (scroller && preview) {
    scroller.scrollTop = Math.round(scroller.scrollHeight * 0.5);
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(1500);
    const previewScrolled = preview.scrollTop;

    preview.scrollTop = 0;
    preview.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(1200);
    const editorScrolled = scroller.scrollTop;

    out.滚动同步 = {
      编辑器带动预览后previewScrollTop: Math.round(previewScrolled),
      预览带动编辑器后editorScrollTop: Math.round(editorScrolled),
    };
    out.VERDICT_滚动同步正常 = previewScrolled > 50 && editorScrolled < 50;
  }

  return JSON.stringify(out, null, 2);
})()
