$Root = (Get-Location).Path
$Out = "$Root\Polylogue.ico"
Add-Type -AssemblyName System.Drawing
function Draw([int]$n) {
    $bmp = New-Object System.Drawing.Bitmap $n, $n, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    # rounded-square background, deep ink gradient
    $r = [int]($n * 0.22)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $path.AddArc(0, 0, $d, $d, 180, 90); $path.AddArc($n - $d - 1, 0, $d, $d, 270, 90)
    $path.AddArc($n - $d - 1, $n - $d - 1, $d, $d, 0, 90); $path.AddArc(0, $n - $d - 1, $d, $d, 90, 90)
    $path.CloseFigure()
    $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush ((New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $n, $n), [System.Drawing.Color]::FromArgb(38, 44, 66), [System.Drawing.Color]::FromArgb(16, 18, 30))
    $g.FillPath($br, $path)
    $c = $n / 2.0
    $ring = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(110, 255, 255, 255)), ([single][Math]::Max(1, $n * 0.03))
    $rr = $n * 0.27
    $g.DrawEllipse($ring, [single]($c - $rr), [single]($c - $rr), [single](2 * $rr), [single](2 * $rr))
    $core = $n * 0.15
    $g.FillEllipse([System.Drawing.Brushes]::White, [single]($c - $core), [single]($c - $core), [single](2 * $core), [single](2 * $core))
    $cols = @(@(255, 170, 70), @(70, 130, 255), @(30, 190, 140), @(170, 110, 255))
    $ang = @(-90, 20, 140, 235)
    for ($i = 0; $i -lt 4; $i++) {
        $a = $ang[$i] * [Math]::PI / 180
        $dx = $c + $rr * [Math]::Cos($a); $dy = $c + $rr * [Math]::Sin($a)
        $s = $n * 0.075
        $b = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb($cols[$i][0], $cols[$i][1], $cols[$i][2]))
        $g.FillEllipse($b, [single]($dx - $s), [single]($dy - $s), [single](2 * $s), [single](2 * $s))
    }
    $g.Dispose()
    return $bmp
}
$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = @()
foreach ($n in $sizes) {
    $bmp = Draw $n
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngs += , $ms.ToArray()
    if ($n -eq 256) { $bmp.Save("$Root\icon-preview.png", [System.Drawing.Imaging.ImageFormat]::Png) }
}
$fs = [System.IO.File]::Create($Out)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $n = $sizes[$i]; $w = if ($n -ge 256) { 0 } else { $n }
    $bw.Write([byte]$w); $bw.Write([byte]$w); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32)
    $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
    $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Close()
