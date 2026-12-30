# Rebuilds tests/acad/fixtures with the installed AutoCAD: drawings made by AutoCAD plus what AutoCAD measures and shows in them.
param([string]$Node = 'node')
$t = $PSScriptRoot; $f = Join-Path $t 'fixtures'; $tmp = Join-Path $env:TEMP 'axial-acad-make'
New-Item -ItemType Directory -Force $f, $tmp | Out-Null
$ascii = New-Object Text.ASCIIEncoding; $fs = $f.Replace('\', '/'); $dump = [IO.File]::ReadAllText("$t\dump.lsp")
function Invoke-Acad([string]$Name, [string]$Body) {
  [IO.File]::WriteAllText("$tmp\$Name.scr", $Body, $ascii)
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$t\core.ps1" -Script "$tmp\$Name.scr" -Log "$tmp\$Name.log"
}
Remove-Item "$f\*.dwg", "$f\*.dxf", "$f\*.tsv" -ErrorAction SilentlyContinue
$end = "`n_.QUIT`n_Y`n"
Invoke-Acad 'ref' ($dump + "`n" + [IO.File]::ReadAllText("$t\reference.lsp") + "`n(ax-dump `"$fs/ref.tsv`")`n(setvar `"FILEDIA`" 0)`n(command `"_.SAVEAS`" `"2018`" `"$fs/ref.dwg`")`n(command `"_.SAVEAS`" `"2000`" `"$fs/ref2000.dwg`")" + $end)
Invoke-Acad 'splines' ($dump + "`n" + [IO.File]::ReadAllText("$t\splines.lsp") + "`n(ax-dump `"$fs/splines.tsv`")`n(setvar `"FILEDIA`" 0)`n(command `"_.SAVEAS`" `"2018`" `"$fs/splines.dwg`")" + $end)
Invoke-Acad 'ucs' ($dump + "`n" + [IO.File]::ReadAllText("$t\ucs.lsp") + "`n(ax-dump `"$fs/ucs.tsv`")`n(setvar `"FILEDIA`" 0)`n(command `"_.SAVEAS`" `"2018`" `"$fs/ucs.dwg`")" + $end)
& $Node "$t\formats.mjs" "$tmp\formats.scr" "$t\dump.lsp" "$f\formats.dwg" "$f\formats.tsv"
& powershell -NoProfile -ExecutionPolicy Bypass -File "$t\core.ps1" -Script "$tmp\formats.scr" -Log "$tmp\formats.log"
# the same drawings as DXF, also written by AutoCAD
foreach ($n in 'ref', 'splines', 'ucs', 'formats') {
  [IO.File]::WriteAllText("$tmp\dxf.scr", "(setvar `"FILEDIA`" 0)`n(command `"_.DXFOUT`" `"$fs/$n.dxf`" `"_V`" `"2018`" `"16`")" + $end, $ascii)
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$t\core.ps1" -Script "$tmp\dxf.scr" -Drawing "$f\$n.dwg" -Log "$tmp\dxf-$n.log"
}
Get-ChildItem $f | Select-Object Name, Length
