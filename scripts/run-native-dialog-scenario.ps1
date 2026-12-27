# ============================================================================
# 原生文件对话框（另存为 / 打开）的端到端验收
# ----------------------------------------------------------------------------
# 【要解决的缺口】
#   CDP 连的是应用自己的 WebView，**点不到 Windows 原生的文件对话框**。
#   所以"导出"和"导入"的最后一步（用户在原生框里选路径）一直没被真机验过。
#
# 【怎么绕过 CDP 的限制】
#   原生对话框是真正的 Win32 窗口（类名 #32770）。
#   但 **UI Automation 这条路走不通**（实测）：
#     - UIA 从桌面根枚举，**根本看不到这个对话框**（它是"被拥有的弹出窗口"，
#       而 UIA 的 RootElement 只列桌面根的直接子窗口）；
#     - 就算用 AutomationElement.FromHandle 强行拿到它，
#       Windows 11 的"另存为"把控件放在 XAML 宿主里，
#       UIA 把「文件名」输入框和「保存」按钮都报成 ControlType.Pane，
#       既没有 ValuePattern 也没有 InvokePattern，点不动也写不进去。
#
#   **能走通的是 Win32 消息**：
#     - 文件名输入框 = 子窗口类名 "Edit"（id 1001 / 41477），用 WM_SETTEXT 写路径；
#     - 确认按钮 = 子窗口类名 "Button" 且 id = 1（IDOK），用 BM_CLICK 点击。
#   这套做法不需要窗口在前台，也不需要装任何 UIA 插件。
#
# 【用法】
#   pwsh scripts/run-native-dialog-scenario.ps1 -Mode export
#   pwsh scripts/run-native-dialog-scenario.ps1 -Mode import
# ============================================================================

param(
    [ValidateSet('export', 'import')]
    [string]$Mode = 'export'
)

$ErrorActionPreference = 'Stop'
$root = 'C:\Users\19114\Desktop\learning\note'
$outDir = "$root\out"
$target = "$outDir\notehub-export.zip"
$importSource = "$outDir\import-me.md"

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public class NativeDialog {
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
    // 三个 SendMessage 变体其实都是 user32 的 SendMessageW，
    // 区别只在最后一个参数的编组方式，所以必须写死 EntryPoint。
    [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageSetText(IntPtr hWnd, uint msg, IntPtr wParam, string lParam);
    [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageGetText(IntPtr hWnd, uint msg, IntPtr wParam, StringBuilder lParam);
    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendMessageCmd(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    const uint WM_SETTEXT = 0x000C;
    const uint WM_GETTEXT = 0x000D;
    const uint BM_CLICK   = 0x00F5;

    public class Win { public IntPtr Handle; public string Class; public string Title; public int Id; }

    public static Win[] AllTop() {
        var list = new System.Collections.Generic.List<Win>();
        EnumWindows((h, l) => {
            var cn = new StringBuilder(256); GetClassNameW(h, cn, 256);
            var tt = new StringBuilder(512); GetWindowTextW(h, tt, 512);
            list.Add(new Win { Handle = h, Class = cn.ToString(), Title = tt.ToString(), Id = 0 });
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }

    public static Win[] Children(IntPtr parent) {
        var list = new System.Collections.Generic.List<Win>();
        EnumChildWindows(parent, (h, l) => {
            var cn = new StringBuilder(256); GetClassNameW(h, cn, 256);
            var tt = new StringBuilder(512); GetWindowTextW(h, tt, 512);
            list.Add(new Win { Handle = h, Class = cn.ToString(), Title = tt.ToString(), Id = GetDlgCtrlID(h) });
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }

    /** 找到类名 #32770 且标题匹配的对话框句柄 */
    public static IntPtr FindDialog(string titleLike) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => {
            var cn = new StringBuilder(256); GetClassNameW(h, cn, 256);
            if (cn.ToString() != "#32770") return true;
            var tt = new StringBuilder(512); GetWindowTextW(h, tt, 512);
            if (titleLike == "" || tt.ToString().Contains(titleLike)) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /** 用 WM_SETTEXT 给控件写文本（系统会跨进程帮我们编组字符串） */
    public static bool SetText(IntPtr hWnd, string text) {
        SendMessageSetText(hWnd, WM_SETTEXT, IntPtr.Zero, text);
        return GetText(hWnd) == text;
    }

    /** 用 WM_GETTEXT 读回文本 */
    public static string GetText(IntPtr hWnd) {
        var sb = new StringBuilder(1024);
        SendMessageGetText(hWnd, WM_GETTEXT, (IntPtr)1024, sb);
        return sb.ToString();
    }

    /** 用 BM_CLICK 点按钮 */
    public static void Click(IntPtr hWnd) {
        SendMessageCmd(hWnd, BM_CLICK, IntPtr.Zero, IntPtr.Zero);
    }
}
'@

# ---------------------------------------------------------------------------
# 工具函数
# ---------------------------------------------------------------------------

# 找到原生文件对话框（按标题关键词），等它出现
function Wait-NativeDialog {
    param([string]$TitleLike, [int]$TimeoutSec = 25)

    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $h = [NativeDialog]::FindDialog($TitleLike)
        if ($h -ne [IntPtr]::Zero) {
            return $h
        }
        Start-Sleep -Milliseconds 250
    }
    return [IntPtr]::Zero
}

# 往"文件名"输入框里写路径
#   怎么找这个输入框：子窗口里类名是 "Edit" 的控件有好几个
#   （一个是文件名框，一个是地址栏那个 ComboBoxEx32 里的）。
#   真正有分量的那个是**当前带文本**的那个——打开对话框时它已经预填了默认文件名。
function Set-DialogFileName {
    param([IntPtr]$Dialog, [string]$Path)

    $candidates = @([NativeDialog]::Children($Dialog) | Where-Object { $_.Class -eq 'Edit' })
    if ($candidates.Count -eq 0) {
        throw '对话框里找不到文件名输入框（类名 Edit 的子窗口）'
    }

    # 优先选当前有文本的那个
    $target = $null
    foreach ($c in $candidates) {
        $text = [NativeDialog]::GetText($c.Handle)
        if ($text) { $target = $c; break }
    }
    if (-not $target) { $target = $candidates[0] }

    $before = [NativeDialog]::GetText($target.Handle)
    $ok = [NativeDialog]::SetText($target.Handle, $Path)
    $after = [NativeDialog]::GetText($target.Handle)
    Write-Host "  文件名输入框（控件 id=$($target.Id)）原值「$before」→ 现在「$after」"
    if (-not $ok) {
        throw "写入路径失败（读回的是「$after」）"
    }
    return $target
}

# 点确认按钮（id=1 即 IDOK：另存为是「保存(&S)」，打开是「打开(&O)」）
function Invoke-DialogOK {
    param([IntPtr]$Dialog)

    $btn = @([NativeDialog]::Children($Dialog) | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq 1 })
    if ($btn.Count -eq 0) {
        throw '对话框里找不到确认按钮（类名 Button 且 id=1）'
    }
    $label = $btn[0].Title
    Write-Host "  点击确认按钮：$label"
    [NativeDialog]::Click($btn[0].Handle)
    return $label
}

# ---------------------------------------------------------------------------
# 准备
# ---------------------------------------------------------------------------

# 关掉可能还开着的旧对话框（上一轮跑失败留下的），
# 不关掉的话后面 Wait-NativeDialog 会找到**那个**旧的，后面的操作就跑偏了。
$stale = [NativeDialog]::FindDialog('')
if ($stale -ne [IntPtr]::Zero) {
    $cancel = @([NativeDialog]::Children($stale) | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq 2 })
    if ($cancel.Count -gt 0) {
        [NativeDialog]::Click($cancel[0].Handle)
        Write-Host '（已关掉上一轮遗留的原生对话框）'
        Start-Sleep -Milliseconds 500
    }
}

New-Item -ItemType Directory -Path $outDir -Force | Out-Null

if ($Mode -eq 'export') {
    Write-Host '=== 1. 让应用弹出原生「另存为」对话框 ==='
    $src = Get-Content "$root\scripts\check-15-open-backup.mjs" -Raw -Encoding utf8
    $src = $src -replace "const MODE = '[^']*'", "const MODE = 'export-vault'"
    $tmp = Join-Path $env:TEMP ('check-15-export-vault-{0}.mjs' -f [guid]::NewGuid().ToString('N'))
    Set-Content -Path $tmp -Value $src -Encoding utf8 -NoNewline
    & node "$root\scripts\cdp.mjs" eval-file $tmp

    Write-Host ''
    Write-Host '=== 2. 找到原生对话框并写路径 ==='
    $dialog = Wait-NativeDialog -TitleLike '压缩包'
    if ($dialog -eq [IntPtr]::Zero) {
        Write-Host '❌ 没找到原生对话框'
        exit 1
    }
    Write-Host "  对话框句柄=$dialog"
    Set-DialogFileName -Dialog $dialog -Path $target | Out-Null

    Write-Host ''
    Write-Host '=== 3. 点「保存」 ==='
    Invoke-DialogOK -Dialog $dialog | Out-Null

    Write-Host ''
    Write-Host '=== 4. 等待导出完成并检查磁盘 ==='
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline -and -not (Test-Path $target)) {
        Start-Sleep -Milliseconds 300
    }
    if (Test-Path $target) {
        Write-Host "✅ 导出文件已生成：$target（$((Get-Item $target).Length) 字节）"
    } else {
        Write-Host '❌ 导出文件没有生成'
        exit 1
    }

    Write-Host ''
    Write-Host '=== 5. 解压看目录结构对不对 ==='
    $unzip = Join-Path $outDir ('unzipped-{0}' -f (Get-Date -Format 'HHmmss'))
    Expand-Archive -Path $target -DestinationPath $unzip -Force
    Get-ChildItem $unzip -Recurse -File | ForEach-Object {
        Write-Host ('  ' + $_.FullName.Substring($unzip.Length + 1))
    }
}
else {
    # 先准备一个待导入的 .md
    $md = @"
---
id: 0199aaaa-bbbb-cccc-dddd-eeeeffff0000
---

# 待导入的笔记

这是从外部拷进来的文件，用来验导入流程。
"@
    Set-Content -Path $importSource -Value $md -Encoding utf8 -NoNewline
    Write-Host "已准备好待导入文件：$importSource"

    Write-Host ''
    Write-Host '=== 1. 让应用弹出原生「打开」对话框 ==='
    $src = Get-Content "$root\scripts\check-15-open-backup.mjs" -Raw -Encoding utf8
    $src = $src -replace "const MODE = '[^']*'", "const MODE = 'import'"
    $tmp = Join-Path $env:TEMP ('check-15-import-{0}.mjs' -f [guid]::NewGuid().ToString('N'))
    Set-Content -Path $tmp -Value $src -Encoding utf8 -NoNewline
    & node "$root\scripts\cdp.mjs" eval-file $tmp

    Write-Host ''
    Write-Host '=== 2. 找到原生对话框并写路径 ==='
    $dialog = Wait-NativeDialog -TitleLike '导入'
    if ($dialog -eq [IntPtr]::Zero) {
        Write-Host '❌ 没找到原生对话框'
        exit 1
    }
    Write-Host "  对话框句柄=$dialog"
    Set-DialogFileName -Dialog $dialog -Path $importSource | Out-Null

    Write-Host ''
    Write-Host '=== 3. 点「打开」 ==='
    Invoke-DialogOK -Dialog $dialog | Out-Null

    Write-Host ''
    Write-Host '=== 4. 等待导入完成 ==='
    Start-Sleep -Seconds 3
    & node "$root\scripts\cdp.mjs" eval-file "$root\scripts\check-16-import-result.mjs"

    Write-Host ''
    Write-Host '=== 5. 磁盘上应该多出一个导入的笔记 ==='
    Get-ChildItem "$root\gui-test-vault" -Recurse -File -Filter *.md | ForEach-Object {
        Write-Host ('  ' + $_.FullName.Substring("$root\gui-test-vault".Length + 1))
    }
}
