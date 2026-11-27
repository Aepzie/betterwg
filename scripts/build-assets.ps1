# Builds resources\icon.ico and resources\wireguard-shim.exe.
# Needs nothing beyond what ships with Windows (.NET Framework 4).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$res = Join-Path $PSScriptRoot '..\resources'
New-Item -ItemType Directory -Force $res | Out-Null
$res = (Resolve-Path $res).Path

# The dial from the app, reduced to an icon: a ring of ticks around a power glyph.
function New-IconPng([int]$s) {
    $bmp = New-Object Drawing.Bitmap $s, $s
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([Drawing.Color]::Transparent)
    $c = $s / 2
    $lime = [Drawing.Color]::FromArgb(255, 198, 255, 58)

    $bg = New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(255, 17, 17, 19))
    $g.FillEllipse($bg, [single](0.02 * $s), [single](0.02 * $s), [single](0.96 * $s), [single](0.96 * $s))

    $big = $s -ge 48
    if ($big) {
        $tick = New-Object Drawing.Pen $lime, ([single](0.02 * $s))
        $tick.StartCap = 'Round'; $tick.EndCap = 'Round'
        for ($i = 0; $i -lt 36; $i++) {
            $a = $i * [Math]::PI / 18
            $r0 = 0.345 * $s
            $r1 = if ($i % 3 -eq 0) { 0.43 * $s } else { 0.395 * $s }
            $g.DrawLine($tick, [single]($c + [Math]::Cos($a) * $r0), [single]($c + [Math]::Sin($a) * $r0),
                [single]($c + [Math]::Cos($a) * $r1), [single]($c + [Math]::Sin($a) * $r1))
        }
    }

    $r = if ($big) { 0.16 * $s } else { 0.25 * $s }
    $w = if ($big) { 0.065 * $s } else { 0.11 * $s }
    $pen = New-Object Drawing.Pen $lime, ([single]$w)
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
    $g.DrawArc($pen, [single]($c - $r), [single]($c - $r), [single](2 * $r), [single](2 * $r), -55, 290)
    $g.DrawLine($pen, [single]$c, [single]($c - 1.2 * $r), [single]$c, [single]($c - 0.15 * $r))

    $ms = New-Object IO.MemoryStream
    $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    , $ms.ToArray()
}

$sizes = 16, 32, 48, 256
$pngs = $sizes | ForEach-Object { , (New-IconPng $_) }
$ico = New-Object IO.MemoryStream
$bw = New-Object IO.BinaryWriter $ico
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $dim = if ($sizes[$i] -eq 256) { 0 } else { $sizes[$i] }
    $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32)
    $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
    $offset += $pngs[$i].Length
}
foreach ($png in $pngs) { $bw.Write($png) }
[IO.File]::WriteAllBytes((Join-Path $res 'icon.ico'), $ico.ToArray())

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw 'csc.exe from .NET Framework 4 was not found' }
& $csc /nologo /target:winexe /optimize+ "/win32icon:$res\icon.ico" "/out:$res\wireguard-shim.exe" (Join-Path $PSScriptRoot 'shim.cs')
if ($LASTEXITCODE -ne 0) { throw 'Building the shim failed' }
"built $res\icon.ico and $res\wireguard-shim.exe"
