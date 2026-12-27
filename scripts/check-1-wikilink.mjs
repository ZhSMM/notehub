// 验收脚本 1：双链 —— 渲染属性 + 点击跳转
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const links = [...document.querySelectorAll('a.wikilink')].map((a) => ({
    title: a.getAttribute('data-wikilink'),
    resolved: a.getAttribute('data-wikilink-resolved'),
    missing: a.className.includes('missing'),
    text: a.textContent.trim(),
  }));

  // 点那个"存在的"双链
  const target = [...document.querySelectorAll('a.wikilink')].find(
    (a) => a.getAttribute('data-wikilink') === 'Tauri 架构',
  );
  if (!target) {
    return JSON.stringify({ links, error: '找不到目标链接' }, null, 2);
  }
  const before = document.body.innerText.slice(0, 200);
  target.click();
  await sleep(1500);
  const after = document.body.innerText.slice(0, 200);

  // 读状态栏最后一段（当前打开的文件名）
  const statusText = document.querySelector('[class*="status"]')?.textContent ?? '';

  return JSON.stringify(
    {
      links,
      跳转前是否含欢迎标题: before.includes('欢迎使用 NoteHub'),
      跳转后是否含架构标题: after.includes('Tauri 架构'),
      跳转后是否还含欢迎标题: after.includes('欢迎使用 NoteHub'),
      状态栏: statusText.trim(),
    },
    null,
    2,
  );
})()
