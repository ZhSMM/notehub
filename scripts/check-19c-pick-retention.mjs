// 验收脚本 19c：点一个保留期预设
//
// 点了之后设置应该**立即落盘**（后端 set_settings 同步写文件），
// 所以外部脚本可以直接读 %APPDATA% 下的 settings.json 来核对。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const panel = document.querySelector('.modal');
  if (!panel) return JSON.stringify({ 错误: '设置面板没有打开' });

  // 点「90 天」那个
  const target = [...panel.querySelectorAll('.settings-option')].find((b) =>
    b.textContent.includes('90 天'),
  );
  if (!target) {
    return JSON.stringify({
      错误: '找不到「90 天」选项',
      选项: [...panel.querySelectorAll('.settings-option')].map((b) =>
        b.textContent.trim().slice(0, 12),
      ),
    });
  }
  target.click();
  await sleep(1200);

  const nowActive = [...panel.querySelectorAll('.settings-option')]
    .filter((b) => b.classList.contains('settings-option--active'))
    .map((b) => b.querySelector('.settings-option__label')?.textContent?.trim());

  const toasts = [...document.querySelectorAll('.toast__message')].map((m) =>
    m.textContent?.trim() ?? '',
  );

  return JSON.stringify(
    {
      点击后高亮的选项: nowActive,
      高亮已经切过去: nowActive.some((t) => t?.includes('90')),
      提示条: toasts,
      有保存成功的提示: toasts.some((t) => t.includes('设置已保存')),
    },
    null,
    2,
  );
})()
