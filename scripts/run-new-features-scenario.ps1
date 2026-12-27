# ============================================================================
# 三个新功能的端到端验收（代码高亮 / 命令面板 / 设置面板）
# ----------------------------------------------------------------------------
# 【为什么单独一个脚本】
#   这三个功能各自要"准备 → 操作 → 断言 → 截图"，
#   串在一个脚本里跑，中途失败也能一眼看出是哪一步。
#
# 【用法】
#   pwsh scripts/run-new-features-scenario.ps1
# ============================================================================

$ErrorActionPreference = 'Stop'
$root = 'C:\Users\19114\Desktop\learning\note'
$shots = "$root\docs\screenshots"
$appData = "$env:APPDATA\com.notehub.desktop\settings.json"

Write-Host '=== 0. 重建测试夹具（含代码块）==='
& pwsh -NoProfile -File "$root\scripts\prepare-test-vault.ps1" | Select-Object -Last 8

Write-Host ''
Write-Host '=== 1. 代码高亮 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-17-code-highlight.mjs"
& node "$root\scripts\cdp.mjs" shot "$shots\08-代码高亮.png"

Write-Host ''
Write-Host '=== 2. 命令面板：Ctrl+K 打开 ==='
& node "$root\scripts\cdp.mjs" key ctrl+k
Start-Sleep -Milliseconds 800
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-18-command-palette.mjs"
& node "$root\scripts\cdp.mjs" shot "$shots\09-命令面板.png"

Write-Host ''
Write-Host '=== 3. 命令面板：输入关键词 → 回车执行 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-18b-palette-exec.mjs"
& node "$root\scripts\cdp.mjs" key Enter
Start-Sleep -Milliseconds 900
& node "$root\scripts\cdp.mjs" eval "JSON.stringify({面板已关闭: !document.querySelector('.command-palette'), 主区是预览模式: Boolean(document.querySelector('.panes--preview'))})"

Write-Host ''
Write-Host '=== 4. 回到分屏模式 ==='
& node "$root\scripts\cdp.mjs" eval "(() => { const b = [...document.querySelectorAll('.segmented__button')].find(x => x.textContent.trim() === '分屏'); if (b) { b.click(); return 'ok'; } return 'no-button'; })()"
Start-Sleep -Milliseconds 600

Write-Host ''
Write-Host '=== 5. 设置面板：打开 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-19b-open-settings.mjs"
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-19-settings.mjs"
& node "$root\scripts\cdp.mjs" shot "$shots\10-设置面板.png"

Write-Host ''
Write-Host '=== 6. 设置面板：改保留期 → 核对落盘 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-19c-pick-retention.mjs"
if (Test-Path $appData) {
    Write-Host "--- settings.json 实际内容 ---"
    Get-Content $appData -Raw -Encoding utf8
} else {
    Write-Host "!! 找不到 $appData"
}

Write-Host ''
Write-Host '=== 7. 恢复默认（30 天）==='
& node "$root\scripts\cdp.mjs" eval "(() => { const b = [...document.querySelectorAll('.settings-option')].find(x => x.textContent.includes('30 天')); if (b) { b.click(); return 'ok'; } return 'no-button'; })()"
Start-Sleep -Milliseconds 800
if (Test-Path $appData) {
    Write-Host (Get-Content $appData -Raw -Encoding utf8)
}
