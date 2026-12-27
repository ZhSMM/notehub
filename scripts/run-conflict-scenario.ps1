# ============================================================================
# 冲突场景端到端验收
# ----------------------------------------------------------------------------
# 【要造出什么场景】
#   编辑器里有一份**没保存**的改动，同时磁盘上的同一个文件被"外部程序"改了。
#   两边不一样 → 应用必须弹冲突对话框，绝不能默默覆盖任何一边。
#
# 【为什么要"持续输入"】
#   自动保存是 800ms 防抖。只要用户还在打字，它就一直被推后。
#   如果先停下来让自动保存跑完，磁盘内容就等于已保存内容，
#   那就变成"干净的编辑器被外部改了"——那是**静默重新载入**的场景，不是冲突。
#
# 【用法】
#   pwsh scripts/run-conflict-scenario.ps1                 # 默认验「重新载入」
#   pwsh scripts/run-conflict-scenario.ps1 -Action keepmine # 验「保留我的」
#
# 【参数】
#   -Action reload    点「重新载入」→ 编辑器应换成磁盘内容，用户打的字消失
#   -Action keepmine  点「保留我的」→ 磁盘应被我的版本覆盖，外部那行消失
# ============================================================================

param(
    [ValidateSet('reload', 'keepmine')]
    [string]$Action = 'reload'
)

$ErrorActionPreference = 'Stop'
$root = 'C:\Users\19114\Desktop\learning\note'
$vault = "$root\gui-test-vault"
$note = "$vault\欢迎.md"

# ---- 0. 开跑前把测试文件重置成干净状态 ----
# 不重置的话，"外部追加的那一行"会一次次叠加，前一次的残留会污染这次结论。
$pristine = @"
---
title: 欢迎
tags:
- 测试
id: 01a2b5a9-5111-766c-b98e-9000e7daff60
created: 2026-12-27T04:01:42.162+00:00
updated: 2026-12-27T05:35:23.508+00:00
---

# 欢迎使用 NoteHub

- 存在的：[[Tauri 架构]]
- 不存在的：[[根本不存在的笔记]]
- 别名：[[Tauri 架构|看看架构]]
- 同名的：[[读书笔记]]
"@
Set-Content -Path $note -Value $pristine -Encoding utf8 -NoNewline
Write-Host "=== 0. 测试文件已重置（$((Get-Item $note).Length) 字节）==="

Write-Host ''
Write-Host '=== 1. 打开笔记并聚焦编辑器 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-10-prep-conflict.mjs"

Write-Host ''
Write-Host '=== 2. 后台持续输入 9 秒（让编辑器一直处于 dirty 状态）==='
$typing = Start-Process -FilePath (Get-Command node).Source `
    -ArgumentList @("$root\scripts\cdp.mjs", 'type', '9000', '改') `
    -WorkingDirectory $root -NoNewWindow -PassThru

Start-Sleep -Seconds 3

Write-Host '=== 3. 从外部修改磁盘上的同一个文件 ==='
$before = (Get-Item $note).Length
Add-Content -Path $note -Value "`n这是一行来自外部编辑器的改动。" -Encoding utf8
Write-Host "外部已追加一行（文件从 $before 字节变化）"

Start-Sleep -Seconds 5

Write-Host ''
Write-Host '=== 4. 检查冲突对话框 ==='
& node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-9-conflict.mjs"

Write-Host ''
Write-Host '=== 5. 截图 ==='
& node "$root\scripts\cdp.mjs" shot "$root\docs\screenshots\05-冲突弹窗.png"

# ---- 先停掉持续输入，再点按钮 ----
# 不停的话，点完按钮后台还在打字，内容又变脏、自动保存又把新内容写回去，
# 磁盘上的最终结果就没法归因到"我点的那一下"了。
if (-not $typing.HasExited) {
    $typing | Stop-Process -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 1

if ($Action -eq 'reload') {
    Write-Host ''
    Write-Host '=== 6. 点「重新载入」→ 编辑器应该换成磁盘上的内容 ==='
    & node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-11-reload.mjs"

    Write-Host ''
    Write-Host '=== 7. 重新载入之后的界面 ==='
    & node "$root\scripts\cdp.mjs" shot "$root\docs\screenshots\06-重新载入之后.png"

    Write-Host ''
    Write-Host '=== 8. 磁盘文件应保留外部那一行（重新载入没有写盘）==='
    $after = Get-Content $note -Raw -Encoding utf8
    Write-Host ("磁盘含外部那句: " + $after.Contains('这是一行来自外部编辑器的改动'))
    Write-Host ("磁盘含用户打的字: " + $after.Contains('改改改'))
}
else {
    Write-Host ''
    Write-Host '=== 6. 点「保留我的」→ 磁盘应该被我的版本覆盖 ==='
    & node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-13-keep-mine.mjs"

    Write-Host ''
    Write-Host '=== 7. 覆盖之后的界面 ==='
    & node "$root\scripts\cdp.mjs" shot "$root\docs\screenshots\07-保留我的之后.png"

    Write-Host ''
    Write-Host '=== 8. 磁盘文件应已被我的版本覆盖（外部那一行消失）==='
    Start-Sleep -Seconds 1
    $after = Get-Content $note -Raw -Encoding utf8
    Write-Host ("磁盘含外部那句（应为 False）: " + $after.Contains('这是一行来自外部编辑器的改动'))
    Write-Host ("磁盘含用户打的字（应为 True）: " + $after.Contains('改改改'))
}
