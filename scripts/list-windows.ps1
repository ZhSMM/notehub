# ============================================================================
# 列出当前桌面上的所有**顶层窗口**（类名 + 标题 + 进程名）
# ----------------------------------------------------------------------------
# 【用途】
#   原生文件对话框是 Win32 窗口（通常类名 #32770），
#   但 Windows 11 上"另存为"也可能用别的宿主类名。
#   找不着的时候就把所有顶层窗口列出来看一眼，看它到底叫什么。
#
# 用法：pwsh scripts/list-windows.ps1
# ============================================================================

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32Enum {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    public class Info { public IntPtr Handle; public string Class; public string Title; public uint Pid; public bool Visible; }
    public static Info[] List() {
        var list = new System.Collections.Generic.List<Info>();
        EnumWindows((h, l) => {
            var cn = new StringBuilder(256); GetClassNameW(h, cn, 256);
            var tt = new StringBuilder(512); GetWindowTextW(h, tt, 512);
            uint pid; GetWindowThreadProcessId(h, out pid);
            list.Add(new Info { Handle = h, Class = cn.ToString(), Title = tt.ToString(), Pid = pid, Visible = IsWindowVisible(h) });
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
}
'@

$rows = foreach ($w in [Win32Enum]::List()) {
    if (-not $w.Visible) { continue }
    $proc = try { (Get-Process -Id $w.Pid -ErrorAction Stop).ProcessName } catch { '?' }
    [pscustomobject]@{
        标题   = $w.Title
        类名   = $w.Class
        进程   = $proc
        PID    = $w.Pid
    }
}

$rows | Where-Object { $_.标题 -or $_.类名 -eq '#32770' } |
    Sort-Object 进程, 标题 | Format-Table -AutoSize -Wrap
