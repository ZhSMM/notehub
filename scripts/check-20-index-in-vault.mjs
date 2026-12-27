// 验收脚本 20：索引库搬进笔记库之后，界面一切照常
//
// 【验什么】
// 1. 树里**不能**出现 index.db / notehub.log 这类系统文件——
//    它们在 `.notehub/` 下，扫描器要跳过这个隐藏目录；
// 2. 状态栏的节点/笔记计数要正确；
// 3. 刚被外部新建的笔记应该已经被监听器同步进树里。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(150);
    }
    return null;
  };

  const readCount = () =>
    document.querySelector('[class*="status"]')?.textContent?.match(
      /(\d+) 个节点 \/ (\d+) 篇笔记/,
    );

  const count = await waitFor(() => readCount());
  if (!count) return JSON.stringify({ 错误: '读不到状态栏计数' });

  const treeTitles = [...document.querySelectorAll('span.tree-row__title')].map((e) =>
    e.textContent.trim(),
  );

  // 系统文件绝不能出现在树里
  const leaked = treeTitles.filter((t) =>
    /index\.db|notehub\.log|\.notehub|\.db|shm|wal/i.test(t),
  );

  return JSON.stringify(
    {
      状态栏计数: `${count[1]} 个节点 / ${count[2]} 篇笔记`,
      树里的标题: treeTitles,
      系统文件混进树里: leaked,
      树是干净的: leaked.length === 0,
      外部新建的笔记已同步: treeTitles.includes('外部新建的笔记'),
    },
    null,
    2,
  );
})()
