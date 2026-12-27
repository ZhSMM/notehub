# ============================================================================
# 准备界面验收用的测试笔记库
# ----------------------------------------------------------------------------
# 【为什么需要这个脚本】
#   界面验收（CDP 那条路）需要一个**结构固定**的库：
#     - 一篇正文里带四种双链（存在 / 不存在 / 带别名 / 同名）的笔记；
#     - 两篇**标题完全一样**的笔记，用来验歧义提示；
#     - 一篇普通笔记。
#   手工建太慢，而且每次建出来的 id 都不同，没法复现历史结论。
#   所以这个脚本把整套夹具一次建好（id 写死，重建后仍然一样）。
#
# 【用法】
#   pwsh scripts/prepare-test-vault.ps1
#
# 【注意】
#   会**重建** gui-test-vault 目录（先删旧再重建）。
#   gui-test-vault 已在 .gitignore 里，属于本地临时夹具，不进版本库。
# ============================================================================

$ErrorActionPreference = 'Stop'
$root = 'C:\Users\19114\Desktop\learning\note'
$vault = "$root\gui-test-vault"

# ---- 0. 旧的先挪走（不直接删，万一你手滑改了里面的东西）----
if (Test-Path $vault) {
    $backup = "$vault.bak"
    if (Test-Path $backup) {
        Write-Host "旧的备份目录已存在：$backup（请自己处理）"
        exit 1
    }
    Move-Item -Path $vault -Destination $backup
    Write-Host "旧夹具已挪到：$backup"
}

New-Item -ItemType Directory -Path $vault -Force | Out-Null
New-Item -ItemType Directory -Path "$vault\甲" -Force | Out-Null
New-Item -ItemType Directory -Path "$vault\乙" -Force | Out-Null

# ---- 1. 欢迎.md：正文里放四种双链 ----
# 【为什么用单引号 here-string（@'...'@）】
#   内容里有 Markdown 的代码围栏 ``` —— 在双引号 here-string 里，
#   反引号是 PowerShell 的转义符，三个连着会被吃掉。
#   单引号 here-string 是**完全字面**的，一个字符都不解释。
$welcome = @'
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

## 代码高亮

下面这段 Rust 代码应该被着色（关键字是红的、字符串是蓝的）：

```rust
fn main() {
    let name = "NoteHub";
    println!("hello, {}", name);
}
```

再来一段没标语言的，应该退化成纯文本：

```
plain text, no language
```
'@
Set-Content -Path "$vault\欢迎.md" -Value $welcome -Encoding utf8 -NoNewline

# ---- 2. 一篇普通笔记（用来验"存在的双链"跳转）----
$tauri = @"
---
id: 01a2b5a9-50ff-70fe-976f-392d6416bb61
---

# Tauri 架构

前端 React，后端 Rust。
"@
Set-Content -Path "$vault\Tauri 架构.md" -Value $tauri -Encoding utf8 -NoNewline

# ---- 3. 两篇同名笔记（用来验歧义提示）----
#    id 故意不同。
#    注意：front-matter 里的 `updated:` **不参与**歧义排序——
#    索引的 `updated_at` 是**扫描时刻**（见 `fs/scanner.rs` 的 `now`），
#    所以"最近更新的那个"是"最近一次被扫描到的那个"，不是文件里写的那个时间。
$jia = @"
---
id: 01a2b5f5-2ffd-75fa-827b-315e723af725
---

# 读书笔记

甲目录里的这篇。
"@
Set-Content -Path "$vault\甲\读书笔记.md" -Value $jia -Encoding utf8 -NoNewline

$yi = @"
---
id: 01a2b5f5-2fe7-75ae-8c85-d31e864de38c
---

# 读书笔记

乙目录里的这篇，标题一样。
"@
Set-Content -Path "$vault\乙\读书笔记.md" -Value $yi -Encoding utf8 -NoNewline

# ---- 4. 文件夹的侧车文件（文件夹没法写 front-matter，ID 存这里）----
#    注意：`.notehub` 是**隐藏**目录，Set-Content 不会自动创建它，得先建。
New-Item -ItemType Directory -Path "$vault\甲\.notehub" -Force | Out-Null
New-Item -ItemType Directory -Path "$vault\乙\.notehub" -Force | Out-Null

$metaJia = @"
{
  "id": "01a2b5f5-2fd9-7457-b331-86111c2df6d5",
  "starred": false
}
"@
Set-Content -Path "$vault\甲\.notehub\meta.json" -Value $metaJia -Encoding utf8 -NoNewline

$metaYi = @"
{
  "id": "01a2b5f5-2fd2-7489-89e2-d84adf2e0254",
  "starred": false
}
"@
Set-Content -Path "$vault\乙\.notehub\meta.json" -Value $metaYi -Encoding utf8 -NoNewline

# ---- 5. 一万字的长文档（用来验滚动同步在大文档上不卡顿）----
#    结构：20 个小节，每节 1 个二级标题 + 9 个段落。
#    这样预览里会有 ~200 个带 data-src-line 的块，
#    二分查找和视口定位才有实际意义（几十个块的话谁都能跑得快）。
$sentences = @(
    '本地笔记软件的核心矛盾在于，数据既要能被用户直接接管，又不能让应用的状态散落在各处。',
    '把 Markdown 文件当成唯一数据源，意味着任何一次编辑最终都落在一段用户看得懂的文本里。',
    '索引只是派生数据，它的作用是让查询变快，而不是成为记录的权威来源。',
    '一旦索引和文件产生分歧，正确的做法永远是让文件赢，因为文件才是用户亲手写下的东西。',
    '回收站选择物理移动而不是直接删除，前者让撤销变成一次普通的文件移动。',
    '双链存标题而不是路径，代价是标题会撞车，好处是改名之后链接不会断。',
    '中文检索的难点不在数据库，而在分词：连续的中文在很多分词器眼里只是一个个长词。',
    '滚动同步用源码行号当公共语言，预览和编辑器于是不必知道对方的内部结构。',
    '防抖会让同步看起来慢一点，但它换来的是不会来回反弹，这笔买卖很划算。',
    '自动保存之所以要等用户停下来，是因为不停下来的话每一次按键都可能触发一次写盘。',
    '冲突弹窗宁可多问一句，也不要替用户决定丢掉哪一份改动。',
    '真正难的不是把功能做出来，而是让功能在用户意料之外的情况下也不丢数据。',
    '性能预算的意义不是追求极限，而是知道在什么地方可以妥协、在什么地方不能让步。',
    '每次重构都应该留下一条能被自动验证的证据，否则谁也不知道自己改对了还是改坏了。',
    '界面验收如果全靠肉眼，那么结论就只存在于验收人的记忆里，无法被下一个人复核。',
    '把验收脚本写进仓库，它就变成了可以随时重跑的回归测试。'
)

$sb = [System.Text.StringBuilder]::new()
[void]$sb.AppendLine('---')
[void]$sb.AppendLine('id: 01a2b5a9-5111-766c-b98e-9000e7daff61')
[void]$sb.AppendLine('---')
[void]$sb.AppendLine('')
[void]$sb.AppendLine('# 长笔记（性能测试用）')
[void]$sb.AppendLine('')

for ($section = 1; $section -le 20; $section++) {
    [void]$sb.AppendLine("## 第 $section 节")
    [void]$sb.AppendLine('')
    for ($p = 0; $p -lt 9; $p++) {
        # 每段取 3 句，句子按固定步长推进，保证内容确定（可复现）
        $s1 = $sentences[($section * 3 + $p * 5) % $sentences.Count]
        $s2 = $sentences[($section * 3 + $p * 5 + 6) % $sentences.Count]
        $s3 = $sentences[($section * 3 + $p * 5 + 11) % $sentences.Count]
        [void]$sb.AppendLine("$s1$s2$s3")
        [void]$sb.AppendLine('')
    }
}

$longDoc = $sb.ToString()
Set-Content -Path "$vault\长笔记.md" -Value $longDoc -Encoding utf8 -NoNewline
$charCount = $longDoc.Length
Write-Host "长笔记.md 已生成：$charCount 个字符"

Write-Host ''
Write-Host '测试库已重建：'
Get-ChildItem $vault -Recurse -File | ForEach-Object {
    Write-Host ('  ' + $_.FullName.Substring($vault.Length + 1))
}
Write-Host ''
Write-Host '下一步：'
Write-Host '  1) $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ''--remote-debugging-port=9333'''
Write-Host '  2) & ''src-tauri\target\release\notehub.exe'' ''gui-test-vault'''
Write-Host '  3) pwsh scripts/run-conflict-scenario.ps1'
Write-Host '  4) node scripts/cdp.mjs eval-file scripts/check-14-bigdoc-perf.mjs'
