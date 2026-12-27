// 验收脚本 19b：打开设置面板
//
// 点顶栏的「设置」按钮。设置面板是普通浮层，CDP 点得到。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const btn = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '设置',
  );
  if (!btn) {
    return JSON.stringify({
      错误: '顶栏没有「设置」按钮',
      顶栏按钮: [...document.querySelectorAll('.toolbar__button')].map((b) =>
        b.textContent.trim(),
      ),
    });
  }
  btn.click();
  await sleep(800);
  return JSON.stringify({ 已点击设置按钮: true, 面板已出现: Boolean(document.querySelector('.modal')) });
})()
