# 生成应用图标：32x32.png / 128x128.png / 256x256.png + 多尺寸 icon.ico
# 用法：pwsh -File scripts/make-icons.ps1
# 说明：ICO 文件可以内嵌 PNG 数据（Vista 之后的系统都支持），这里手工拼 ICO 容器，
# 以便一次性写入多个尺寸，避免依赖外部图像工具。

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'src-tauri\icons'
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

function New-RoundedRectPath([System.Drawing.RectangleF]$rect, [float]$radius) {
    $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc(($rect.Right - $d), $rect.Y, $d, $d, 270, 90)
    $path.AddArc(($rect.Right - $d), ($rect.Bottom - $d), $d, $d, 0, 90)
    $path.AddArc($rect.X, ($rect.Bottom - $d), $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-AppBitmap([int]$size) {
    $bmp = [System.Drawing.Bitmap]::new($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($size * 0.06)
    $w = [float]($size - 2 * $pad)
    $rect = [System.Drawing.RectangleF]::new($pad, $pad, $w, $w)
    $radius = [float]($size * 0.22)
    $path = New-RoundedRectPath $rect $radius

    $top = [System.Drawing.Color]::FromArgb(255, 37, 99, 235)
    $bottom = [System.Drawing.Color]::FromArgb(255, 14, 165, 233)
    $brush = [System.Drawing.Drawing2D.LinearGradientBrush]::new($rect, $top, $bottom, 45)
    $g.FillPath($brush, $path)

    # 画一个 "N"，代表 Note
    $fontSize = [float]($size * 0.52)
    $font = [System.Drawing.Font]::new('Segoe UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $fmt = [System.Drawing.StringFormat]::new()
    $fmt.Alignment = [System.Drawing.StringAlignment]::Center
    $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
    $textRect = [System.Drawing.RectangleF]::new(0, 0, $size, $size)
    $g.DrawString('N', $font, [System.Drawing.Brushes]::White, $textRect, $fmt)

    $g.Dispose()
    return $bmp
}

function Save-Png([System.Drawing.Bitmap]$bmp, [string]$path) {
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
}

# --- 单张 PNG ---
foreach ($size in 32, 128, 256) {
    $bmp = New-AppBitmap $size
    Save-Png $bmp (Join-Path $outDir "$size`x$size.png")
    $bmp.Dispose()
}

# --- 多尺寸 ICO ---
$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = @()
foreach ($size in $sizes) {
    $bmp = New-AppBitmap $size
    $ms = [System.IO.MemoryStream]::new()
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngs += ,$ms.ToArray()
    $bmp.Dispose()
    $ms.Dispose()
}

$count = $sizes.Count
$header = [byte[]]::new(6)
[void][BitConverter]::GetBytes([uint16]0).CopyTo($header, 0)
[void][BitConverter]::GetBytes([uint16]1).CopyTo($header, 2)
[void][BitConverter]::GetBytes([uint16]$count).CopyTo($header, 4)

$dir = [byte[]]::new(16 * $count)
$offset = 6 + 16 * $count
for ($i = 0; $i -lt $count; $i++) {
    $base = $i * 16
    $w = if ($sizes[$i] -ge 256) { 0 } else { $sizes[$i] }
    $dir[$base + 0] = [byte]$w
    $dir[$base + 1] = [byte]$w
    $dir[$base + 2] = 0
    $dir[$base + 3] = 0
    [void][BitConverter]::GetBytes([uint16]1).CopyTo($dir, ($base + 4))
    [void][BitConverter]::GetBytes([uint16]32).CopyTo($dir, ($base + 6))
    [void][BitConverter]::GetBytes([uint32]$pngs[$i].Length).CopyTo($dir, ($base + 8))
    [void][BitConverter]::GetBytes([uint32]$offset).CopyTo($dir, ($base + 12))
    $offset += $pngs[$i].Length
}

$icoPath = Join-Path $outDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$fs.Write($header, 0, $header.Length)
$fs.Write($dir, 0, $dir.Length)
foreach ($p in $pngs) { $fs.Write($p, 0, $p.Length) }
$fs.Close()

Write-Output '图标已生成：'
Get-ChildItem $outDir | ForEach-Object { "  {0}  {1} bytes" -f $_.Name, $_.Length }
