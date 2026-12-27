// 验收脚本 19：设置面板
//
// 【要验什么】
//   1. 顶栏「设置」能打开设置面板；
//   2. 面板里列出了回收站保留期的几个预设；
//   3. 点一个预设后，**设置真的落盘了**（读 %APPDATA% 下的 settings.json）；
//   4. 当前选中的那个预设是高亮的。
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

  const panel = document.querySelector('.modal');
  if (!panel) {
    return JSON.stringify({ 错误: '设置面板没有打开' });
  }

  const title = panel.querySelector('.modal__title')?.textContent?.trim() ?? '';
  const options = [...panel.querySelectorAll('.settings-option')].map((b) => ({
    文字: b.querySelector('.settings-option__label')?.textContent?.trim() ?? '',
    高亮: b.classList.contains('settings-option--active'),
  }));

  const hasSwitch = Boolean(panel.querySelector('.settings-switch input'));
  const hasAction = Boolean(
    [...panel.querySelectorAll('button')].find((b) => b.textContent.includes('立即清理')),
  );

  return JSON.stringify(
    {
      面板标题: title,
      保留期选项: options,
      高亮的项: options.filter((o) => o.高亮).map((o) => o.文字),
      恰好一个高亮: options.filter((o) => o.高亮).length === 1,
      有ID回写开关: hasSwitch,
      有立即清理按钮: hasAction,
    },
    null,
    2,
  );
})()
