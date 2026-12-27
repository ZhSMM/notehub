// 验收脚本 14：一万字文档的滚动同步性能
//
// 【要回答的问题】
//   设计文档 §14 第 7 步「一万字文档的滚动同步不卡顿」一直是 ⬜。
//   这一步要量三个数：
//     1. 打开一万字文档要多久（IPC 读文件 + 渲染 + React 提交）；
//     2. 一次滚动同步的**端到端延迟**是多少毫秒
//        （含 100ms 防抖，减去防抖就是真正的计算耗时）；
//     3. 连续滚动过程中有没有**长任务**（>50ms 的主线程阻塞），
//        以及滚动过程中掉帧多少。
//
// 【为什么用 PerformanceObserver 而不是感觉】
//   "卡不卡顿"是个主观词。掉帧数和长任务数是能测的客观量，
//   这样以后换了编辑器/换了算法，可以拿数字对比，而不是靠感觉。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };

  // ---- 0. 关掉可能开着的浮层 ----
  document.querySelector('[class*="modal"] button, [class*="dialog"] button')?.click();
  await sleep(300);

  // ---- 1. 打开长笔记，顺便量"打开耗时" ----
  const row = [...document.querySelectorAll('.tree-row')].find((r) =>
    r.textContent.includes('长笔记'),
  );
  if (!row) return JSON.stringify({ 错误: '找不到「长笔记」这一行' });

  const t0 = performance.now();
  row.querySelector('span.tree-row__title')?.click();

  const preview = document.querySelector('[class*="preview"]');
  const scroller = document.querySelector('.cm-scroller');
  if (!preview || !scroller) {
    return JSON.stringify({ 错误: '找不到滚动容器', 有编辑器: !!scroller, 有预览: !!preview });
  }

  // 等预览把块都渲染出来（块数稳定 = 渲染完了）
  const ready = await waitFor(() => {
    const n = document.querySelectorAll('[data-src-line]').length;
    return n > 100 ? n : null;
  }, 15000);
  const openMs = performance.now() - t0;

  if (!ready) return JSON.stringify({ 错误: '预览没有渲染出足够的块', 打开耗时ms: Math.round(openMs) });

  // 文档规模
  const editorText = document.querySelector('.cm-content')?.innerText ?? '';
  const chars = editorText.length;

  // ---- 2. 确保同步开关是开的 ----
  //    先探一次：滚一下编辑器，看预览动不动；不动就把「同步」按钮点开再探。
  const probeOnce = async () => {
    scroller.scrollTop = 0;
    preview.scrollTop = 0;
    await sleep(300);
    const before = preview.scrollTop;
    scroller.scrollTop = scroller.scrollHeight * 0.4;
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(700);
    return preview.scrollTop !== before;
  };

  let linked = await probeOnce();
  let toggled = false;
  if (!linked) {
    const syncBtn = [...document.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === '同步',
    );
    if (syncBtn) {
      syncBtn.click();
      toggled = true;
      await sleep(600);
      linked = await probeOnce();
    }
  }
  if (!linked) {
    return JSON.stringify({
      错误: '滚动同步没有联动（可能是没开分屏，或同步开关点不到）',
      找到同步按钮: Boolean(
        [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '同步'),
      ),
    });
  }

  // ---- 3. 量一次同步的端到端延迟 ----
  //    做法：先给预览挂一个一次性 scroll 监听，
  //    然后滚动编辑器 → 记 t0 → 预览真的滚动了 → 记 t1。
  const measureSyncLatency = async (ratio) => {
    preview.scrollTop = 0;
    scroller.scrollTop = 0;
    await sleep(350);

    const target = scroller.scrollHeight * ratio;
    const before = preview.scrollTop;

    return await new Promise((resolve) => {
      let done = false;
      const finish = (ms) => {
        if (done) return;
        done = true;
        preview.removeEventListener('scroll', onScroll, true);
        resolve({ 耗时ms: ms === null ? null : Math.round(ms), 预览动了: ms !== null, 预览滚动前: before });
      };
      const onScroll = () => finish(performance.now() - t);
      preview.addEventListener('scroll', onScroll, true);

      const t = performance.now();
      scroller.scrollTop = target;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      // 兜底：2 秒内没反应就认为这次没联动
      setTimeout(() => finish(null), 2000);
    });
  };

  const latencies = [];
  for (const ratio of [0.15, 0.35, 0.55, 0.75, 0.9]) {
    latencies.push({ 位置: `${Math.round(ratio * 100)}%`, ...(await measureSyncLatency(ratio)) });
    await sleep(250);
  }

  // ---- 4. 连续滚动：数长任务 + 数掉帧 ----
  const longTasks = [];
  let observer = null;
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTasks.push(Math.round(entry.duration));
      }
    });
    observer.observe({ entryTypes: ['longtask'] });
  } catch (e) {
    longTasks.push(-1); // 这个环境不支持 longtask
  }

  // 边滚边数帧
  let frames = 0;
  let running = true;
  const countFrames = () => {
    if (!running) return;
    frames++;
    requestAnimationFrame(countFrames);
  };
  requestAnimationFrame(countFrames);

  const scrollStart = performance.now();
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * (i / steps);
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(16); // 约等于 60fps 的节奏
  }
  const scrollMs = performance.now() - scrollStart;
  running = false;

  await sleep(300);
  observer?.disconnect();

  const realLongTasks = longTasks.filter((d) => d > 0);

  return JSON.stringify(
    {
      文档规模: {
        编辑器字数: chars,
        预览块数: ready,
        编辑器可滚动高度: scroller.scrollHeight,
      },
      打开耗时ms: Math.round(openMs),
      同步开关: toggled ? '原本是关的，已打开' : '本来就是开的',
      同步延迟_含100ms防抖: latencies,
      同步延迟_扣除防抖后估算ms: latencies.map((l) =>
        l.耗时ms === null ? null : l.耗时ms - 100,
      ),
      连续滚动: {
        滚了多少步: steps + 1,
        用了ms: Math.round(scrollMs),
        平均每步ms: Math.round(scrollMs / (steps + 1)),
        长任务数_超过50ms: realLongTasks.length,
        长任务耗时ms: realLongTasks,
        期间渲染帧数: frames,
        理论满帧数: Math.round((scrollMs / 1000) * 60),
      },
    },
    null,
    2,
  );
})()
