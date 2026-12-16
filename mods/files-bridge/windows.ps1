# Files Bridge on Windows (https://github.com/Flabib/herdr-files-bridge, Apache-2.0): the
# transfers and the free-name placing, with only what Windows ships (PowerShell and its OpenSSH
# scp), no Git Bash.
#
#   -Op fetch -Job <file>   download (detached): copy or scp into a hidden temporary folder next
#                           to the target, then claim a free name ("a (1).txt")
#   -Op send  -Job <file>   upload (detached): copy or scp the files into a temporary folder
#   -Op place -Tmp <dir> -Dir <dir>   move what an upload put in Tmp into Dir under free names,
#                           print the names used, remove Tmp
#
# A job file is JSON: { status, mode: "scp" | "cp", src, dir, name, isDir } for fetch,
# { status, mode, files, dest } for send. A detached job writes its log to <status>.log, a
# download's placed path to <status>.dest and, last, its exit code to <status>.
param([Parameter(Mandatory = $true)][string]$Op, [string]$Job, [string]$Tmp, [string]$Dir)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Moves src into dir as name, or "name (1).ext", "name (2).ext", ...; never replaces anything:
# File.Move and Directory.Move fail when the target exists, so two transfers finishing
# together can't take the same name.
function Claim([string]$Src, [string]$To, [string]$Name, [bool]$IsDir) {
  $base = $Name; $ext = ''
  if (-not $IsDir -and $Name -match '^(.+)(\.[^.]*)$') { $base = $Matches[1]; $ext = $Matches[2] }
  $dest = Join-Path $To $Name; $i = 0
  while ($true) {
    try {
      if ($IsDir) { [IO.Directory]::Move($Src, $dest) } else { [IO.File]::Move($Src, $dest) }
      return $dest
    } catch {
      if (-not (Test-Path -LiteralPath $dest)) { throw }
    }
    $i++; $dest = Join-Path $To ('{0} ({1}){2}' -f $base, $i, $ext)
  }
}

# Windows' own scp; ssh never prompts, so a transfer can't hang. Its messages become the log.
function Invoke-Scp([string[]]$List) {
  $scp = Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe'
  $ErrorActionPreference = 'Continue'
  $out = & $scp -r -p -o BatchMode=yes -o ConnectTimeout=15 @List 2>&1 | ForEach-Object { "$_" } | Out-String
  return @{ code = $LASTEXITCODE; log = $out }
}

$fwd = { param($p) $p -replace '\\', '/' }

if ($Op -eq 'place') {
  try {
    foreach ($item in @(Get-ChildItem -LiteralPath $Tmp -Force)) {
      $dest = Claim $item.FullName $Dir $item.Name $item.PSIsContainer
      Split-Path -Leaf $dest
    }
  } finally { Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue }
  exit 0
}

$j = [IO.File]::ReadAllText($Job) | ConvertFrom-Json
$st = $j.status; $code = 1; $log = ''; $tmp = $null
try {
  if ($Op -eq 'fetch') {
    $tmp = Join-Path $j.dir ('.herdr-download.' + [IO.Path]::GetRandomFileName().Replace('.', ''))
    [void][IO.Directory]::CreateDirectory($tmp)
    $out = Join-Path $tmp $j.name
    if ($j.mode -eq 'scp') { $r = Invoke-Scp @($j.src, (& $fwd $out)); $code = $r.code; $log = $r.log }
    else { Copy-Item -LiteralPath $j.src -Destination $out -Recurse -Force; $code = 0 }
    if ($code -eq 0) {
      $dest = Claim $out $j.dir $j.name ([bool]$j.isDir)
      [IO.File]::WriteAllText("$st.dest", (& $fwd $dest))
    }
  } elseif ($Op -eq 'send') {
    if ($j.mode -eq 'scp') { $r = Invoke-Scp (@($j.files) + @($j.dest)); $code = $r.code; $log = $r.log }
    else { foreach ($f in @($j.files)) { Copy-Item -LiteralPath $f -Destination $j.dest -Recurse -Force }; $code = 0 }
  }
} catch {
  $log += ($_ | Out-String); $code = 1
} finally {
  if ($tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
[IO.File]::WriteAllText("$st.log", $log)
[IO.File]::WriteAllText($st, "$code")
