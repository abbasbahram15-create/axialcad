# Runs AutoCAD's command-line engine on a drawing, isolated from the user's own AutoCAD settings.
# usage: core.ps1 -Script <file.scr> [-Drawing <in.dwg>] [-Log <file>]
param([Parameter(Mandatory)][string]$Script, [string]$Drawing, [string]$Log, [int]$Seconds = 150)
$exe = Get-ChildItem 'C:\Program Files\Autodesk\AutoCAD 20*\accoreconsole.exe' | Sort-Object FullName | Select-Object -Last 1 -ExpandProperty FullName
if (-not $exe) { 'AutoCAD is not installed'; exit 3 }
$home2 = Join-Path $env:TEMP 'axial-acad-profile'; New-Item -ItemType Directory -Force $home2 | Out-Null
$a = @(); if ($Drawing) { $a += '/i', "`"$Drawing`"" }; $a += '/s', "`"$Script`"", '/l', 'en-US', '/isolate', 'axialtest', "`"$home2`""
$o = [IO.Path]::GetTempFileName()
$p = Start-Process $exe -ArgumentList $a -NoNewWindow -PassThru -RedirectStandardOutput $o
if (-not $p.WaitForExit($Seconds * 1000)) { Stop-Process -Id $p.Id -Force; "timed out after $Seconds s" }
$t = ([IO.File]::ReadAllText($o, [Text.Encoding]::Unicode)) -replace '[\x08\x00]', ''; Remove-Item $o
if ($Log) { [IO.File]::WriteAllText($Log, $t) } else { $t }
