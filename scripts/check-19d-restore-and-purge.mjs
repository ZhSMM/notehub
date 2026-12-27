// 验收脚本 19d：恢复默认保留期 + 真机点一次「立即清理过期条目」
//
// 【为什么单独写这个】
//   「立即清理」是设置面板里唯一一个有"副作用"的按钮：
//   它会真的去删磁盘上的文件。前面 19/19b/19c 只验了"按钮在不在""点击有没有反应"，
//   这里补上"点了之后前端→后端→磁盘"整条链路真的能跑通。
//
//   夹具库里通常没有过期条目，所以预期提示是「没有超过保留期的条目」；
//   出现"清理失败"或干脆没提示，说明链路断了。
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const panel = document.querySelector('.modal');
  if (!panel) return JSON.stringify({ 错误: '设置面板没有打开' });

  // ---- 1. 恢复 30 天 ----
  const restore = [...panel.querySelectorAll('.settings-option')].find((b) =>
    b.textContent.includes('30 天'),
  );
  if (!restore) {
    return JSON.stringify({ 错误: '找不到「30 天」选项' });
  }
  restore.click();
  await sleep(1200);

  const activeAfterRestore = [...panel.querySelectorAll('.settings-option')]
    .filter((b) => b.classList.contains('settings-option--active'))
    .map((b) => b.querySelector('.settings-option__label')?.textContent?.trim());

  // ---- 2. 点「立即清理过期条目」----
  // 每次点击前先清掉旧提示条，免得把上一步的「设置已保存」当成清理结果
  document.querySelectorAll('.toast__message').forEach((n) => n.remove());

  const purgeBtn = [...panel.querySelectorAll('.settings-action')].find((b) =>
    b.textContent.includes('立即清理'),
  );
  if (!purgeBtn) {
    return JSON.stringify({
      错误: '找不到「立即清理」按钮',
      按钮: [...panel.querySelectorAll('.settings-action')].map((b) => b.textContent.trim()),
    });
  }
  const wasDisabled = purgeBtn.disabled;
  purgeBtn.click();
  await sleep(1500);

  const toasts = [...document.querySelectorAll('.toast__message')].map(
    (m) => m.textContent?.trim() ?? '',
  );

  return JSON.stringify(
    {
      恢复后高亮: activeAfterRestore,
      恢复成功: activeAfterRestore.some((t) => t?.includes('30')),
      清理按钮之前是否禁用: wasDisabled,
      清理后的提示条: toasts,
      有清理结果提示: toasts.some(
        (t) => t.includes('没有超过保留期') || t.includes('已清理'),
      ),
      没有报错: !toasts.some((t) => t.includes('失败')),
    },
    null,
    2,
  );
})()
