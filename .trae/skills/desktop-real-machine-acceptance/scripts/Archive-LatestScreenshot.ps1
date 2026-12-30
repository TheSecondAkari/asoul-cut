# Copy the newest computer-use screenshot from the system temp folder into the
# acceptance screenshot directory. Run immediately after taking a screenshot.
# Use a two-digit ordered prefix for -Name, e.g. 06-bug-fixed.jpg.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [Parameter(Mandatory = $true)][string]$DestDir,
  [string]$ScreenshotRoot = (Join-Path $env:LOCALAPPDATA 'Temp\trae\computer-use')
)

$ErrorActionPreference = 'Stop'
$latest = Get-ChildItem -Path $ScreenshotRoot -Recurse -Filter *.jpg -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime |
  Select-Object -Last 1
if (-not $latest) {
  throw ("no screenshot found under {0}" -f $ScreenshotRoot)
}

New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
$dest = Join-Path $DestDir $Name
Copy-Item -Path $latest.FullName -Destination $dest -Force
$dest
