// 验收脚本 8（修复后，重做）：新建笔记后，状态栏的节点/笔记计数要自动刷新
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

  const before = readCount();
  if (!before) return JSON.stringify({ 错误: '读不到计数' });

  // 1. 点「新建笔记」——会弹出一个内联输入框
  const newBtn = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '新建笔记',
  );
  if (!newBtn) return JSON.stringify({ 错误: '找不到「新建笔记」按钮' });
  newBtn.click();
  await sleep(500);

  // 2. 找到那个输入框，输入标题并回车
  const input = await waitFor(() =>
    [...document.querySelectorAll('input')].find(
      (i) => i.offsetParent !== null && i.value === '',
    ),
  );
  if (!input) {
    return JSON.stringify({
      错误: '没找到内联输入框',
      可见输入框: [...document.querySelectorAll('input')].map((i) => ({
        type: i.type,
        placeholder: i.placeholder,
        visible: i.offsetParent !== null,
      })),
    });
  }

  const setValue = (el, value) => {
    // React 受控输入框必须走原生 setter + 派发 input 事件，
    // 直接改 .value 不会触发 onChange
    const proto = Object.getPrototypeOf(el);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setValue(input, '计数验证笔记');
  await sleep(300);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await sleep(600);

  // 3. 等计数刷新
  const changed = await waitFor(() => {
    const now = readCount();
    return now && now[1] !== before[1] ? now : null;
  });

  const treeTitles = [...document.querySelectorAll('span.tree-row__title')].map((e) =>
    e.textContent.trim(),
  );

  return JSON.stringify(
    {
      新建前: `${before[1]} 节点 / ${before[2]} 笔记`,
      新建后: changed ? `${changed[1]} 节点 / ${changed[2]} 笔记` : '（8 秒内没刷新）',
      自动刷新: !!changed,
      树里是否出现新笔记: treeTitles.includes('计数验证笔记'),
    },
    null,
    2,
  );
})()
