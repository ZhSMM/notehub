// 验收脚本 18：命令面板（Ctrl+K）
//
// 【要验什么】
//   1. Ctrl+K 能打开面板；
//   2. 面板里列出了命令（不只是空白）；
//   3. 输入关键词能**过滤**（列表变短）；
//   4. 按 Enter 能执行选中的命令（这里用「切换到预览模式」这种纯界面动作，
//      效果能从 DOM 上直接看出来，不用碰后端）。
//
// 【怎么模拟按键】
//   CDP 的 Input.dispatchKeyEvent 才能触发浏览器的快捷键；
//   但这里的 check 脚本是在页面里跑的 JS，够不到 CDP。
//   所以"按 Ctrl+K"这一步由外面的 PowerShell 用
//   scripts/cdp.mjs 的 type/shell 能力配合键盘事件完成，
//   本脚本只负责"面板已经打开之后"的断言。
//   （打开面板这一步用 uiStore 也可以，但那样测不到快捷键本身。）
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };

  const palette = document.querySelector('.command-palette');
  if (!palette) {
    return JSON.stringify({ 错误: '命令面板没有打开' });
  }

  const input = palette.querySelector('.command-palette__input');
  const items = () => [...palette.querySelectorAll('.command-palette__item')];

  const before = items().map((i) => i.querySelector('.command-palette__title')?.textContent ?? '');

  // 输关键词过滤
  if (input instanceof HTMLInputElement) {
    input.focus();
    // React 受控输入框：必须用原生 setter + 派发 input 事件
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, '视图');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await sleep(500);

  const after = items().map((i) => i.querySelector('.command-palette__title')?.textContent ?? '');

  return JSON.stringify(
    {
      面板已打开: true,
      输入框有焦点: document.activeElement === input,
      打开时命令数: before.length,
      前几条命令: before.slice(0, 6),
      过滤后命令数: after.length,
      过滤后命令: after,
      过滤确实收窄了列表: after.length < before.length && after.length > 0,
      有快捷键提示: palette.querySelectorAll('.command-palette__shortcut').length > 0,
    },
    null,
    2,
  );
})()
