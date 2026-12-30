# Generates launcher icons into android/res from public/icons/icon-512.png and icon-maskable-512.png.
# icon-foreground-512.png and icon-mono-512.png are used when present. A placeholder is drawn for a missing source.
param([string]$Src, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-Canvas([int]$n) {
    $b = New-Object System.Drawing.Bitmap($n, $n, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.SmoothingMode = 'AntiAlias'
    $g.PixelOffsetMode = 'HighQuality'
    return $b, $g
}
function New-Placeholder {
    $b, $g = New-Canvas 512
    $g.Clear([System.Drawing.Color]::FromArgb(255, 10, 13, 24))
    $v = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 139, 108, 255), 34)
    $c = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 53, 214, 238), 14)
    $v.LineJoin = 'Round'
    $pts = [System.Drawing.Point[]]@((New-Object System.Drawing.Point(150, 360)), (New-Object System.Drawing.Point(256, 140)), (New-Object System.Drawing.Point(362, 360)))
    $g.DrawPolygon($v, $pts)
    $g.DrawLine($c, 256, 250, 256, 330)
    $g.DrawLine($c, 216, 290, 296, 290)
    $g.Dispose(); $v.Dispose(); $c.Dispose()
    return $b
}
function Get-Source([string]$name) {
    $p = Join-Path $Src $name
    if (Test-Path -LiteralPath $p) { return New-Object System.Drawing.Bitmap((Resolve-Path -LiteralPath $p).Path) }
    Write-Host "icons: $name missing, using a placeholder"
    return New-Placeholder
}
# Draws $img centred, scaled to $inner px, on an $n px canvas, optionally through a colour matrix.
function Save-Icon($img, [int]$n, [int]$inner, [string]$path, $attr) {
    $b, $g = New-Canvas $n
    $o = [int](($n - $inner) / 2)
    $rect = New-Object System.Drawing.Rectangle($o, $o, $inner, $inner)
    if ($null -eq $attr) { $attr = New-Object System.Drawing.Imaging.ImageAttributes }
    $attr.SetWrapMode('TileFlipXY')
    $g.DrawImage($img, $rect, 0, 0, $img.Width, $img.Height, 'Pixel', $attr)
    $g.Dispose()
    $b.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $b.Dispose()
}

$icon = Get-Source 'icon-512.png'
$mask = Get-Source 'icon-maskable-512.png'
$fgArt = $null; $monoArt = $null
if (Test-Path -LiteralPath (Join-Path $Src 'icon-foreground-512.png')) { $fgArt = Get-Source 'icon-foreground-512.png' }
if (Test-Path -LiteralPath (Join-Path $Src 'icon-mono-512.png')) { $monoArt = Get-Source 'icon-mono-512.png' }
$bg = $mask.GetPixel(2, 2)
$bgLum = (0.299 * $bg.R + 0.587 * $bg.G + 0.114 * $bg.B) / 255

# Monochrome: white, alpha = how far each pixel's luminance is from the background.
$gain = 2.5
if ($bgLum -gt 0.5) { $gain = -2.5 }
$m = New-Object System.Drawing.Imaging.ColorMatrix
$m.Matrix00 = 0; $m.Matrix11 = 0; $m.Matrix22 = 0; $m.Matrix33 = 0
$m.Matrix03 = 0.299 * $gain; $m.Matrix13 = 0.587 * $gain; $m.Matrix23 = 0.114 * $gain
$m.Matrix40 = 1; $m.Matrix41 = 1; $m.Matrix42 = 1; $m.Matrix43 = - $bgLum * $gain
$mono = New-Object System.Drawing.Imaging.ImageAttributes
$mono.SetColorMatrix($m)

$densities = @{ mdpi = 1.0; hdpi = 1.5; xhdpi = 2.0; xxhdpi = 3.0; xxxhdpi = 4.0 }
foreach ($d in $densities.Keys) {
    $dir = Join-Path $Out "mipmap-$d"
    New-Item -ItemType Directory -Force $dir | Out-Null
    $legacy = [int](48 * $densities[$d])
    $full = [int](108 * $densities[$d])
    # The maskable art fills the 72dp visible area of the 108dp adaptive canvas.
    $art = [int](72 * $densities[$d])
    Save-Icon $icon $legacy $legacy (Join-Path $dir 'ic_launcher.png') $null
    # Supplied adaptive layers cover the whole 108dp canvas; otherwise derive them from the maskable art.
    if ($fgArt) { Save-Icon $fgArt $full $full (Join-Path $dir 'ic_launcher_foreground.png') $null }
    else { Save-Icon $mask $full $art (Join-Path $dir 'ic_launcher_foreground.png') $null }
    if ($monoArt) { Save-Icon $monoArt $full $full (Join-Path $dir 'ic_launcher_monochrome.png') $null }
    else { Save-Icon $mask $full $art (Join-Path $dir 'ic_launcher_monochrome.png') $mono.Clone() }
}
New-Item -ItemType Directory -Force (Join-Path $Out 'mipmap-anydpi-v26'), (Join-Path $Out 'values') | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $Out 'mipmap-anydpi-v26\ic_launcher.xml'), @'
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/icon_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
'@, $utf8)
$hex = '#{0:x2}{1:x2}{2:x2}' -f $bg.R, $bg.G, $bg.B
[IO.File]::WriteAllText((Join-Path $Out 'values\icon_background.xml'), "<?xml version=`"1.0`" encoding=`"utf-8`"?>`n<resources><color name=`"icon_background`">$hex</color></resources>`n", $utf8)
$icon.Dispose(); $mask.Dispose()
