// 验收脚本 18b：命令面板**执行**一条命令
//
// 【要验什么】
//   在面板里输入"预览"，选中「切换到预览模式」，按回车之后
//   主区域真的变成了预览模式（.panes--preview 出现）。
//
// 【为什么挑这条命令来验】
//   它是**纯界面**动作：只改 uiStore 里的 viewMode，不碰后端、
//   不碰磁盘，所以结果可以直接从 DOM 上读出来，结论干净。
//
// 【注意】
//   本脚本只负责"输入关键词"。回车由外面用
//   `node scripts/cdp.mjs key Enter` 发出去（真实的键盘事件）。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const palette = document.querySelector('.command-palette');
  if (!palette) return JSON.stringify({ 错误: '命令面板没有打开' });

  const input = palette.querySelector('.command-palette__input');
  if (!(input instanceof HTMLInputElement)) {
    return JSON.stringify({ 错误: '找不到输入框' });
  }
  input.focus();

  // React 受控输入框：原生 setter + 派发 input 事件
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;
  setter?.call(input, '预览');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(500);

  const titles = [...palette.querySelectorAll('.command-palette__title')].map(
    (n) => n.textContent?.trim() ?? '',
  );

  return JSON.stringify(
    {
      过滤后候选: titles,
      第一条是预览模式: titles[0]?.includes('预览'),
    },
    null,
    2,
  );
})()
