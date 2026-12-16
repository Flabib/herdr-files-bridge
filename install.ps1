# Installs (or updates) the files-bridge mod into the Herdr app on Windows and points the Files
# panel of the layout on screen at it. Herdr's own layouts are read-only, so a shipped one is
# cloned first (as <layout>-files-bridge) and the window switches to the clone.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1
#
# Undo: switch back with ctrl-shift-l, then delete %USERPROFILE%\.config\herdr-app\mods\files-bridge
# and the cloned layout file.
$ErrorActionPreference = 'Stop'

$app = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE '.config\herdr-app' }
$mod = Join-Path $app 'mods\files-bridge'

if (-not (Get-Command herdr-app -ErrorAction SilentlyContinue)) { throw 'herdr-app not found: install the Herdr desktop app and start it once.' }

# herdr-app.exe is a GUI-subsystem program: PowerShell neither waits for it nor sets
# $LASTEXITCODE, so it runs through Start-Process -Wait, with its output read from files.
function Invoke-Herdr([string[]]$Arguments) {
  $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
  try {
    $quoted = $Arguments | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }
    $p = Start-Process herdr-app -ArgumentList $quoted -Wait -PassThru -NoNewWindow -RedirectStandardOutput $out -RedirectStandardError $err
    [pscustomobject]@{ Code = $p.ExitCode; Out = [IO.File]::ReadAllText($out); Err = [IO.File]::ReadAllText($err) }
  } finally { Remove-Item -LiteralPath $out, $err -ErrorAction SilentlyContinue }
}
if (-not (Test-Path -LiteralPath (Join-Path $app 'mods'))) { throw "No Herdr app folder at ${app}: start Herdr once first." }

# 1. The mod. An update replaces its files; nothing else in the app folder is touched.
if (Test-Path -LiteralPath $mod) { "Updating $mod"; Remove-Item -LiteralPath $mod -Recurse -Force } else { "Installing $mod" }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'mods\files-bridge') -Destination $mod -Recurse
$check = Invoke-Herdr @('check', $mod)
($check.Err + $check.Out).Trim().Split("`n") | Where-Object { $_ -match 'check (passed|failed)|error' } | ForEach-Object { $_.Trim() }
if ($check.Code -ne 0) { Write-Error "herdr-app check failed:`n$($check.Err)" }

# 2. The layout on screen. Needs a running Herdr window.
$status = $null
try { $status = (Invoke-Herdr @('status')).Out | ConvertFrom-Json } catch { }
if (-not $status.layout) {
  Write-Warning "Herdr isn't running: start it and run this again to switch the Files panel."
  exit 0
}
$layout = $status.layout
if ($layout -in 'main', 'terminals', 'win98') {
  $clone = "$layout-files-bridge"
  $cloneFile = Join-Path $app "layouts\$clone.json"
  if (-not (Test-Path -LiteralPath $cloneFile)) {
    Invoke-Herdr @('do', 'layout.clone', '--name', $layout, '--as', $clone) | Out-Null
    for ($i = 0; $i -lt 50 -and -not (Test-Path -LiteralPath $cloneFile); $i++) { Start-Sleep -Milliseconds 100 }
  } else {
    Invoke-Herdr @('do', 'layout.switch', '--name', $clone) | Out-Null
  }
  $layout = $clone
}
$file = Join-Path $app "layouts\$layout.json"
$text = [IO.File]::ReadAllText($file)

if ($text -match '"mod":\s*"files-bridge"') {
  "Layout $layout already uses files-bridge."
} elseif ($text -match '"mod":\s*"(files|file-icons|files-transfer)"') {
  [IO.File]::WriteAllText($file, ($text -replace '"mod":\s*"(files|file-icons|files-transfer)"', '"mod": "files-bridge"'))
  "Layout ${layout}: the Files panel now uses files-bridge."
} else {
  Write-Warning "Layout $layout has no Files panel. Add a block with `"content`": { `"mod`": `"files-bridge`" } where you want it."
}
'Done. Right-click a file or folder in Files.'
