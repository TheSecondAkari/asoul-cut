# Run the asoul-cut CLI in a hidden window and poll until it exits.
# Terminals are protected apps for Computer Use, so acceptance runs always go
# through this script. The caller Shell still needs dangerouslyDisableSandbox.
# See SKILL.md section 1.2.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  # Semicolon-separated args. Passing an array across `powershell -File`
  # splits elements into positional parameters. Example:
  #   'export;BV1xx;-P;2;-k;audio'
  [Parameter(Mandatory = $true)][string]$Arguments,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Tag = 'cli',
  [int]$TimeoutSeconds = 180,
  [int]$PollSeconds = 3
)

$ErrorActionPreference = 'Stop'
$argList = $Arguments -split ';' |
  ForEach-Object { $_.Trim() } |
  Where-Object { $_ -ne '' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stdout = Join-Path $OutDir ("{0}.stdout.txt" -f $Tag)
$stderr = Join-Path $OutDir ("{0}.stderr.txt" -f $Tag)

$p = Start-Process -FilePath $Exe -ArgumentList $argList -PassThru `
  -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
while (-not $p.HasExited -and (Get-Date) -lt $deadline) {
  Start-Sleep -Seconds $PollSeconds
}

if (-not $p.HasExited) {
  $parentPid = $p.Id
  Stop-Process -Id $parentPid -Force -ErrorAction SilentlyContinue
  # The console launcher spawns an asoul-cut.exe child; kill it too on timeout.
  Get-CimInstance Win32_Process -Filter ("ParentProcessId={0}" -f $parentPid) -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  throw ("CLI timeout after {0}s ({1})" -f $TimeoutSeconds, $Tag)
}

[pscustomobject]@{
  ExitCode = $p.ExitCode
  Stdout   = $stdout
  Stderr   = $stderr
}
