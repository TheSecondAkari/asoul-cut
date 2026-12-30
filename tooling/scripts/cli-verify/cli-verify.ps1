# CLI 分支快速验证（Windows 专用）
#
# 覆盖 O07 严格边界拒绝、O08/O09 忙拒绝与批量并发、O10 运行中/陈旧卡片展示、
# O11/O12 的 --include-output 与 clean 跳过运行中、O12 空目录清理。
# 同时覆盖完整/切片 SRT、独立弹幕 XML + ASS、无 FFmpeg 与双文件清理。
# O16 skill 导出共用 Node 用例；仅测 skill 可用 pnpm verify:cli --phase skill --cli <路径>，无需登录。
#
# 安全措施：
#   1. 启动前确认没有 asoul-cut-cli 进程；
#   2. 把 %APPDATA%\com.asoulcut.desktop.tauri\cli-tasks 整体改名备份，
#      全部用例在空的 cli-tasks 中执行，结束后恢复；脚本中断也会提示恢复路径；
#   3. 不触碰登录凭据、免责声明设置与 GUI 的 tasks 目录。
#
# 用法：
#   pwsh -File tooling/scripts/cli-verify/cli-verify.ps1
#   pwsh -File tooling/scripts/cli-verify/cli-verify.ps1 -Cli <asoul-cut-cli.exe 路径>
#   pwsh -File tooling/scripts/cli-verify/cli-verify.ps1 -Phase contract   # 只跑无下载的协议/参数用例
#   pwsh -File tooling/scripts/cli-verify/cli-verify.ps1 -Phase media      # 只跑导出/删除/锁定用例
# 产物与报告：apps/desktop-tauri/.tmp/cli-verify/<时间戳>/
# 退出码：0 全部通过；1 存在失败；2 预检失败。

param(
  [string]$Cli = '',
  [string]$Bvid = 'BV1rR4y157pq',
  [int]$Page = 2,
  [ValidateSet('all', 'contract', 'media', 'cancel')]
  [string]$Phase = 'all'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
# 管道写入 node 的标准输入必须无 BOM：[System.Text.Encoding]::UTF8 会写入 EF BB BF，
# 导致 cli-verify-text.cjs 的 JSON.parse 失败。
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..\..\..')).Path
$appRoot = Join-Path $repoRoot 'apps\desktop-tauri'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$runDir = Join-Path $appRoot ".tmp\cli-verify\$stamp"
$outDir = Join-Path $runDir 'out'
$logDir = Join-Path $runDir 'logs'
$reportJson = Join-Path $runDir 'report.json'
$reportMd = Join-Path $runDir 'report.md'

$dataRoot = Join-Path $env:APPDATA 'com.asoulcut.desktop.tauri\cli-tasks'
$backupRoot = "$dataRoot.bak-$stamp"

if (-not $Cli) {
  $candidates = @(
    (Join-Path $appRoot 'src-tauri\target\release\asoul-cut-cli.exe'),
    (Join-Path $appRoot 'src-tauri\target\debug\asoul-cut-cli.exe')
  )
  $Cli = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $Cli -or -not (Test-Path $Cli)) {
  Write-Host '预检失败：找不到 asoul-cut-cli.exe，请用 -Cli 指定。' -ForegroundColor Red
  exit 2
}
$Cli = (Resolve-Path $Cli).Path

if (Get-Process asoul-cut-cli -ErrorAction SilentlyContinue) {
  Write-Host '预检失败：仍有 asoul-cut-cli 进程在运行，先停止后重试。' -ForegroundColor Red
  exit 2
}

New-Item -ItemType Directory -Path $outDir, $logDir -Force | Out-Null

$script:caseIndex = 0
$script:results = New-Object System.Collections.Generic.List[object]
$script:busyProc = $null

function Run-Cli {
  param([string[]]$Arguments)
  $script:caseIndex++
  $errFile = Join-Path $logDir ("stderr-$($script:caseIndex).log")
  $stdout = (& $Cli @Arguments 2> $errFile | Out-String)
  $code = $LASTEXITCODE
  $stdout | Set-Content -Path (Join-Path $logDir "stdout-$($script:caseIndex).log") -Encoding utf8
  $stderr = if (Test-Path $errFile) { Get-Content -Raw -Path $errFile } else { '' }
  [pscustomobject]@{ Code = $code; Stdout = $stdout; Stderr = $stderr }
}

function Add-Result {
  param([string]$Name, [bool]$Pass, [int]$ExitCode, [string]$Detail)
  $script:results.Add([pscustomobject]@{
      case = $Name; pass = $Pass; exitCode = $ExitCode; detail = $Detail
    })
  $mark = if ($Pass) { 'PASS' } else { 'FAIL' }
  $color = if ($Pass) { 'Green' } else { 'Red' }
  Write-Host ("[{0}] {1} — {2}" -f $mark, $Name, $Detail) -ForegroundColor $color
}

function Add-Skip {
  param([string]$Name, [string]$Detail)
  $script:results.Add([pscustomobject]@{
    case = $Name; pass = $null; state = 'SKIP'; exitCode = 0; detail = $Detail
  })
  Write-Host "[SKIP] $Name — $Detail" -ForegroundColor Yellow
}

function Export-Text {
  param([string]$Case, [string]$Name, [string]$Kind, [double[]]$Range = @(),
    [string]$SubtitleId = '', [string]$FullPath = '')
  $r = $null
  try {
    $arguments = @('export', $Bvid, '-P', "$Page", '-k', $Kind, '--out', $outDir, '--name', $Name,
      '--ffmpeg-source', 'system', '--json')
    if ($Range.Count -eq 2) { $arguments += @('--clip', '--start', "$($Range[0])", '--end', "$($Range[1])") }
    else { $arguments += '--full' }
    if ($SubtitleId) { $arguments += @('--subtitle-id', $SubtitleId) }
    $savedPath = $env:PATH
    try {
      $env:PATH = ''
      $r = Run-Cli $arguments
    } finally { $env:PATH = $savedPath }
    $doc = ConvertFrom-Json $r.Stdout
    if ($doc.exitCode -ne $r.Code -or $r.Stderr) { throw '文本 JSON 退出码不符或 stderr 不静默' }
    $payload = @{
      document = $doc; kind = $Kind; outputDirectory = $outDir
      range = $(if ($Range.Count -eq 2) { @($Range) } else { $null })
      fullPath = $(if ($FullPath) { $FullPath } else { $null })
    } | ConvertTo-Json -Depth 30 -Compress
    $checkError = Join-Path $logDir "text-check-$($script:caseIndex).stderr.log"
    $checked = $payload | & node (Join-Path $scriptDir 'cli-verify-text.cjs') 2> $checkError | Out-String
    $checkCode = $LASTEXITCODE
    $detail = Get-Content -Raw $checkError
    if ($checkCode -eq 3) {
      Add-Skip $Case "$detail；见 stderr-$($script:caseIndex).log"
      return $null
    }
    if ($checkCode -ne 0) { throw $detail }
    $checked = ConvertFrom-Json $checked
    Add-Result $Case $true $r.Code $checked.detail
    [pscustomobject]@{ TaskId = $doc.results[0].taskId; Files = @($checked.files); Detail = $checked.detail }
  } catch {
    Add-Result $Case $false $(if ($r) { $r.Code } else { -1 }) $_.Exception.Message
    return $null
  }
}

function Get-Items {
  $r = Run-Cli @('tasks', 'list', '--json', '--limit', '100')
  if ($r.Code -ne 0) { throw "tasks list 失败，退出码 $($r.Code)" }
  return (ConvertFrom-Json $r.Stdout).items
}

function Format-ClipTime([double]$Seconds) {
  $total = [long][Math]::Floor([Math]::Max(0, $Seconds) + 0.5)
  $h = [int]($total / 3600)
  $m = [int](($total % 3600) / 60)
  $s = [int]($total % 60)
  if ($h -gt 0) { return ('{0:D2}h{1:D2}m{2:D2}s' -f $h, $m, $s) }
  return ('{0:D2}m{1:D2}s' -f $m, $s)
}
function Export-Mini {
  param([string]$Name, [switch]$NoRange)
  $arguments = @('export', $Bvid, '-P', "$Page", '-k', 'audio',
    '--start', '00:00', '--end', '00:05', '--out', $outDir, '--name', $Name)
  if ($NoRange) { $arguments += @('--name-with-range', 'false') }
  $arguments += '--json'
  $r = Run-Cli $arguments
  $doc = ConvertFrom-Json $r.Stdout
  $entry = $doc.results | Select-Object -First 1
  $outputPath = if ($entry) { $entry.result.outputPath } else { '' }
  $range = if ($entry) { $entry.actualRange } else { $null }
  $nameOk = $false
  $expectedName = ''
  if ($outputPath -and $range) {
    $extension = [IO.Path]::GetExtension($outputPath)
    $suffix = if ($NoRange) {
      ''
    } else {
      "_$(Format-ClipTime $range.startSeconds)-$(Format-ClipTime $range.endSeconds)"
    }
    $expectedName = "${Name}${suffix}${extension}"
    $nameOk = [IO.Path]::GetFileName($outputPath) -eq $expectedName
  }
  [pscustomobject]@{
    Code = $r.Code; Doc = $doc; Entry = $entry
    TaskId = $entry.taskId
    OutputPath = $outputPath
    ExpectedName = $expectedName
    ActualName = if ($outputPath) { [IO.Path]::GetFileName($outputPath) } else { '' }
    NameOk = $nameOk
  }
}

# 预检：必须已登录，否则 1080P/音频用例不稳定。
$status = Run-Cli @('auth', 'status', '--json')
if ($status.Code -ne 0) {
  Write-Host "预检失败：CLI 未登录（退出码 $($status.Code)），请先 auth login。" -ForegroundColor Red
  exit 2
}

Write-Host "CLI: $Cli"
Write-Host "临时目录: $runDir"
Write-Host "隔离 cli-tasks: $dataRoot -> $backupRoot"
Write-Host ''

$restoreNeeded = $false
try {
  if (Test-Path $dataRoot) {
    Rename-Item -Path $dataRoot -NewName (Split-Path -Leaf $backupRoot)
    $restoreNeeded = $true
  }
  New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null

  # 空目录 clean 必须在隔离目录刚建立时检查，避免被前面的失败用例留下卡片。
  if ($Phase -in @('all', 'media')) {
    $r = Run-Cli @('tasks', 'clean', '--json')
    $doc = ConvertFrom-Json $r.Stdout
    Add-Result 'O12 空目录 clean' ($r.Code -eq 0 -and $doc.deleted -eq 0) $r.Code `
      "deleted=$($doc.deleted) status=$($doc.status)"
  }

  # ===== 协议与参数用例（无下载，秒级）=====
  if ($Phase -in @('all', 'contract')) {
    $r = Run-Cli @('--help')
    Add-Result 'O01 根帮助' ($r.Code -eq 0 -and $r.Stdout -match 'export' -and $r.Stdout -match 'tasks') $r.Code ''

    $helpOk = $true
    $helpDetail = @()
    foreach ($cmd in 'auth', 'resolve', 'export', 'tasks') {
      $h = Run-Cli @($cmd, '--help')
      if ($h.Code -ne 0 -or $h.Stdout -notmatch '退出码' -or $h.Stdout -notmatch [regex]::Escape($cmd)) { $helpOk = $false }
      $helpDetail += "$cmd=$($h.Code)"
    }
    Add-Result 'O01 分命令帮助' $helpOk 0 ($helpDetail -join ' ')
    $r = Run-Cli @('export', '--help')
    Add-Result 'O01 帮助包含独立弹幕' ($r.Code -eq 0 -and $r.Stdout -match 'video\|audio\|subtitle\|danmaku') $r.Code ''

    $r = Run-Cli @('--version')
    Add-Result 'O02 --version' ($r.Code -eq 0 -and $r.Stdout -match 'asoul-cut-cli\s+\d') $r.Code $r.Stdout.Trim()
    $r = Run-Cli @('--version', 'extra')
    Add-Result 'O02 --version 附加参数' ($r.Code -eq 2) $r.Code ''

    # 共用用例操作移动后的 CLI 副本，子进程 PATH 为空；只写本轮目录。
    $skillError = Join-Path $logDir 'skill-check.stderr.log'
    $skillJson = & node (Join-Path $scriptDir 'cli-verify-skill.cjs') `
      --cli $Cli --out (Join-Path $runDir 'skill-cases') --json 2> $skillError | Out-String
    $skillCode = $LASTEXITCODE
    $skillJson | Set-Content -Path (Join-Path $logDir 'skill-check.json') -Encoding utf8
    try {
      if ($skillCode -notin @(0, 1)) { throw (Get-Content -Raw $skillError) }
      $skillReport = ConvertFrom-Json $skillJson
      if (-not $skillReport.results -or $skillReport.exitCode -ne $skillCode) { throw 'skill 核验报告或退出码不符' }
      foreach ($item in $skillReport.results) {
        Add-Result $item.case ($item.state -eq 'PASS') $(if ($item.state -eq 'PASS') { 0 } else { 1 }) $item.detail
      }
    } catch {
      Add-Result 'O16 skill 套件执行' $false $skillCode $_.Exception.Message
    }

    $r = Run-Cli @('bogus-command')
    Add-Result 'O13 未知命令' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', $Bvid, '-P', "$Page", '--json', '--json-events')
    Add-Result 'O13 --json 与 --json-events 互斥' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', '--json')
    Add-Result 'O13 export 缺来源' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', $Bvid, '--kind', 'gif', '--json')
    Add-Result 'O13 非法 --kind' ($r.Code -eq 2) $r.Code ''

    foreach ($kind in 'subtitle', 'danmaku') {
      foreach ($flag in '--with-subtitle', '--with-danmaku') {
        $r = Run-Cli @('export', $Bvid, '--kind', $kind, $flag, '--json')
        $doc = ConvertFrom-Json $r.Stdout
        Add-Result "O13 独立 $kind 拒绝 $flag" `
          ($r.Code -eq 2 -and $doc.v -eq 1 -and $doc.exitCode -eq 2 -and $doc.error.kind -eq 'INVALID_ARGUMENT' -and -not $r.Stderr) $r.Code ''
      }
    }

    $r = Run-Cli @('export', $Bvid, '--start', '00:xx', '--json')
    Add-Result 'O13 非法时间' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', $Bvid, '--full', '--clip', '--start', '00:00', '--end', '00:05', '--json')
    Add-Result 'O13 --full 与 --clip 冲突' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', $Bvid, '--ffmpeg-source', 'weird', '--json')
    Add-Result 'O14 非法 ffmpeg-source' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('export', $Bvid, '--name-with-range', '--json')
    Add-Result 'O13 --name-with-range 缺值' ($r.Code -eq 2) $r.Code ''
    $r = Run-Cli @('export', $Bvid, '--name-with-range=weird', '--json')
    Add-Result 'O13 --name-with-range 非布尔' ($r.Code -eq 2 -and $r.Stdout -match '只接受 true 或 false') $r.Code ''

    $r = Run-Cli @('resolve', '--json')
    Add-Result 'O06 resolve 缺来源' ($r.Code -eq 2) $r.Code ''

    $r = Run-Cli @('resolve', 'not-a-bvid', '--json')
    Add-Result 'O15 resolve 非法 BV' ($r.Code -eq 2 -and $r.Stdout -match 'INVALID_SOURCE') $r.Code ''

    $r = Run-Cli @('resolve', $Bvid, '-P', "$Page", '--json')
    $ok = $false
    if ($r.Code -eq 0) {
      try { $doc = ConvertFrom-Json $r.Stdout; $ok = $null -ne $doc -and $null -ne $doc.video } catch { $ok = $false }
    }
    Add-Result 'O06 resolve 成功（在线）' $ok $r.Code ''

    $r = Run-Cli @('tasks', 'list', '--limit', '0', '--json')
    Add-Result 'O10 --limit 0' ($r.Code -eq 2) $r.Code ''
    $r = Run-Cli @('tasks', 'list', '--limit', '501', '--json')
    Add-Result 'O10 --limit 501' ($r.Code -eq 2) $r.Code ''
    $r = Run-Cli @('tasks', 'list', '--status', 'bogus', '--json')
    Add-Result 'O10 未知状态' ($r.Code -eq 2) $r.Code ''
    $r = Run-Cli @('tasks', 'list', 'extra', '--json')
    Add-Result 'O10 多余位置参数' ($r.Code -eq 2) $r.Code ''

    $missing = '11111111-1111-4111-8111-111111111111'
    $r = Run-Cli @('tasks', 'rm', $missing, '--json')
    Add-Result 'O11 删除不存在的卡片' ($r.Code -eq 1 -and $r.Stdout -match 'NOT_FOUND') $r.Code ''
    $r = Run-Cli @('export', '--resume', $missing, '--json')
    Add-Result 'O09 续传不存在的卡片' ($r.Code -eq 1 -and $r.Stdout -match 'NOT_FOUND') $r.Code ''
    $r = Run-Cli @('export', '--resume', 'not-a-uuid', '--json')
    Add-Result 'O09 续传 ID 非 UUID' ($r.Code -eq 2) $r.Code ''

    $savedPath = $env:PATH
    try {
      $env:PATH = ''
      $r = Run-Cli @('export', $Bvid, '-P', "$Page", '--ffmpeg-source', 'system', '--json')
    } finally {
      $env:PATH = $savedPath
    }
    Add-Result 'O14 system 来源缺失' ($r.Code -eq 5 -and $r.Stdout -match 'TOOL_MISSING') $r.Code ''
  }

  # 参数用例可能留下失败卡片（如工具缺失在预检前建卡），进入媒体用例前清空。
  if ($Phase -in @('all', 'media')) {
    Run-Cli @('tasks', 'clean', '--include-output', '--json') | Out-Null
  }

  # ===== 导出/删除/锁定用例（有网络与下载）=====
  if ($Phase -in @('all', 'media')) {
  # 1. rm --include-output 删除成品
  $mini = Export-Mini 'verify-rm'
  $product = $mini.OutputPath
  $existsBefore = Test-Path $product
  $r = Run-Cli @('tasks', 'rm', $mini.TaskId, '--include-output', '--json')
  $doc = ConvertFrom-Json $r.Stdout
  $gone = -not (Test-Path $product)
  $wsGone = -not (Test-Path (Join-Path $dataRoot $mini.TaskId))
  Add-Result 'O11 rm --include-output' `
    ($mini.Code -eq 0 -and $existsBefore -and $r.Code -eq 0 -and $doc.deleted -eq 1 -and $gone -and $wsGone) `
    $r.Code "export=$($mini.Code) deleted=$($doc.deleted) 成品删除=$gone 工作区删除=$wsGone"

  # 2. clean --include-output 删除成品
  $mini = Export-Mini 'verify-clean'
  $product = $mini.OutputPath
  $existsBefore = Test-Path $product
  $r = Run-Cli @('tasks', 'clean', '--include-output', '--json')
  $doc = ConvertFrom-Json $r.Stdout
  $gone = -not (Test-Path $product)
  Add-Result 'O12 clean --include-output' `
    ($mini.Code -eq 0 -and $existsBefore -and $r.Code -eq 0 -and $doc.deleted -eq 1 -and $gone) `
    $r.Code "export=$($mini.Code) deleted=$($doc.deleted) 成品删除=$gone"

  # 2b. 切片文件名：默认追加实际区间，false 关闭
  $nameOn = Export-Mini 'verify-name-on'
  $nameOff = Export-Mini 'verify-name-off' -NoRange
  Add-Result 'O07 切片文件名区间后缀' `
    ($nameOn.Code -eq 0 -and $nameOn.NameOk -and $nameOff.Code -eq 0 -and $nameOff.NameOk) 0 `
    "默认=$($nameOn.ActualName) 关闭=$($nameOff.ActualName)"
  foreach ($task in @($nameOn, $nameOff)) {
    if ($task.TaskId) { Run-Cli @('tasks', 'rm', $task.TaskId, '--include-output', '--json') | Out-Null }
  }

  # 3. 已完成卡片：alive 为 false，clean 默认保留成品
  $mini = Export-Mini 'verify-stale'
  $product = $mini.OutputPath
  $items = Get-Items
  $stale = $items | Where-Object { $_.id -eq $mini.TaskId }
  $listed = $null -ne $stale -and $stale.alive -eq $false
  $r = Run-Cli @('tasks', 'clean', '--json')
  $doc = ConvertFrom-Json $r.Stdout
  $kept = Test-Path $product
  Add-Result 'O10 已完成卡片 alive=false / O12 clean 保留成品' `
    ($mini.Code -eq 0 -and $listed -and $r.Code -eq 0 -and $doc.deleted -eq 1 -and $kept) `
    $r.Code "alive=$($stale.alive) deleted=$($doc.deleted) 成品保留=$kept"

  # 文本从非零起点切片；正常样本 27–95 秒，短样本缩短到实际分 P 范围。
  $resolved = Run-Cli @('resolve', $Bvid, '-P', "$Page", '--json')
  $part = (ConvertFrom-Json $resolved.Stdout).resolvedParts | Where-Object { $_.page -eq $Page } | Select-Object -First 1
  if ($resolved.Code -ne 0 -or -not $part -or $part.durationSeconds -lt 10) {
    Add-Result 'O07 文本样本解析' $false $resolved.Code '样本解析失败或分 P 不足 10 秒，文本导出未执行'
  } else {
    $textRange = @([Math]::Min(27, [Math]::Floor($part.durationSeconds / 3)), [Math]::Min(95, [Math]::Floor($part.durationSeconds)))
    $subtitle = $part.catalog.subtitles | Select-Object -First 1
    if ($subtitle) {
      $full = Export-Text -Case 'O07 独立字幕完整 SRT / 无 FFmpeg' -Name 'verify-subtitle-full' -Kind subtitle -SubtitleId $subtitle.id
      if ($full) {
        $null = Export-Text -Case 'O07 独立字幕切片 SRT / 裁剪与时间归零' -Name 'verify-subtitle-clip' `
          -Kind subtitle -Range $textRange -SubtitleId $subtitle.id -FullPath $full.Files[0]
      } else { Add-Skip 'O07 独立字幕切片 SRT' '完整字幕前置未通过' }
    } else {
      foreach ($scope in '完整', '切片') { Add-Skip "O07 独立字幕$scope SRT" '此分 P 未提供字幕轨，未生成或伪造字幕' }
    }
    $dmFull = Export-Text -Case 'O07 独立弹幕完整 XML + ASS / 无 FFmpeg' -Name 'verify-danmaku-full' -Kind danmaku
    $dmClip = $null
    if ($dmFull) {
      $dmClip = Export-Text -Case 'O07 独立弹幕切片 XML + ASS / 时间归零' -Name 'verify-danmaku-clip' `
        -Kind danmaku -Range $textRange -FullPath $dmFull.Files[0]
      $r = Run-Cli @('tasks', 'clean', '--json')
      $items = @(Get-Items)
      $kept = $true
      foreach ($exported in @($dmFull, $dmClip) | Where-Object { $null -ne $_ }) {
        foreach ($file in $exported.Files) { if (-not (Test-Path $file)) { $kept = $false } }
        if ($items | Where-Object { $_.id -eq $exported.TaskId }) { $kept = $false }
      }
      Add-Result 'O12 独立弹幕 clean 默认保留双文件' ($r.Code -eq 0 -and $kept) $r.Code ''
    } else { Add-Skip 'O07 独立弹幕切片 XML + ASS' '完整弹幕前置未通过' }
    foreach ($command in 'rm', 'clean') {
      $exported = Export-Text -Case "O07 独立弹幕 $command 清理前导出" -Name "verify-danmaku-$command" -Kind danmaku
      if ($exported) {
        $arguments = @('tasks', $command)
        if ($command -eq 'rm') { $arguments += $exported.TaskId }
        $r = Run-Cli ($arguments + @('--include-output', '--json'))
        $doc = ConvertFrom-Json $r.Stdout
        $gone = @($exported.Files | Where-Object { Test-Path $_ }).Count -eq 0
        $cardGone = -not (@(Get-Items) | Where-Object { $_.id -eq $exported.TaskId })
        Add-Result "O11/O12 独立弹幕 $command --include-output 删除双文件" `
          ($r.Code -eq 0 -and $doc.deleted -ge 1 -and $gone -and $cardGone) $r.Code "双文件删除=$gone 卡片删除=$cardGone"
      } else { Add-Skip "O11/O12 独立弹幕 $command --include-output" '导出前置未通过' }
    }
  }

  # 4. 忙拒绝 + clean 跳过运行中（长时间导出期间执行）
  $recipe = Join-Path $runDir 'busy-recipe.json'
  @(
    @{ bvid = $Bvid; page = $Page; kind = 'video'; scope = 'full'; out = $outDir; name = 'verify-busy' }
  ) | ConvertTo-Json -Depth 5 -AsArray | Set-Content -Path $recipe -Encoding utf8
  $busyOut = Join-Path $logDir 'busy-stdout.json'
  $busyErr = Join-Path $logDir 'busy-stderr.log'
  $script:busyProc = Start-Process -FilePath $Cli `
    -ArgumentList @('export', '--recipe-file', "`"$recipe`"", '--out', "`"$outDir`"", '--json') `
    -NoNewWindow -PassThru -RedirectStandardOutput $busyOut -RedirectStandardError $busyErr

  $running = $null
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline -and -not $script:busyProc.HasExited) {
    $items = Get-Items
    $running = $items | Where-Object { $_.alive -eq $true } | Select-Object -First 1
    if ($running) { break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $running) {
    Add-Result 'O09 忙拒绝 / O10 运行中展示 / O12 clean 跳过运行中' $false 0 `
      '未在 30 秒内观察到运行中卡片（导出完成太快或启动失败）'
  } else {
    $rm = Run-Cli @('tasks', 'rm', $running.id, '--json')
    $clean = Run-Cli @('tasks', 'clean', '--json')
    $cleanDoc = ConvertFrom-Json $clean.Stdout
    $after = Get-Items
    $stillThere = $null -ne ($after | Where-Object { $_.id -eq $running.id })
    Add-Result 'O09 忙拒绝 / O10 运行中展示 / O12 clean 跳过运行中' `
      ($rm.Code -eq 6 -and $rm.Stdout -match 'TASK_BUSY' -and $clean.Code -eq 0 -and $stillThere) `
      $rm.Code "running=$($running.id) rm=$($rm.Code) cleanDeleted=$($cleanDoc.deleted) 运行卡片保留=$stillThere"
  }
  if ($script:busyProc -and -not $script:busyProc.HasExited) {
    Stop-Process -Id $script:busyProc.Id -Force
    $script:busyProc.WaitForExit(5000) | Out-Null
  }
  $script:busyProc = $null
  Start-Sleep -Seconds 1
  Run-Cli @('tasks', 'clean', '--include-output', '--json') | Out-Null

  # 5. 严格边界：3s/9s 不在 sidx 边界上，应拒绝
  $r = Run-Cli @('export', $Bvid, '-P', "$Page", '--clip', '--start', '00:03', '--end', '00:09',
    '--strict-boundaries', '--out', $outDir, '--name', 'verify-strict', '--json')
  $doc = ConvertFrom-Json $r.Stdout
  $entry = $doc.results | Select-Object -First 1
  $msg = if ($entry -and $entry.error) { $entry.error.message } else { '' }
  Add-Result 'O07 --strict-boundaries 拒绝越界' `
    ($r.Code -eq 2 -and $msg -match '边界') $r.Code "error=$msg"
  }

  # ===== 批次中途取消（向独立控制台注入 Ctrl+C）=====
  if ($Phase -in @('all', 'cancel')) {
    $batchRecipe = Join-Path $runDir 'cancel-recipe.json'
    $specs = 1..6 | ForEach-Object {
      @{ bvid = $Bvid; page = $Page; kind = 'video'; scope = 'full'; out = $outDir; name = "verify-cancel-$_" }
    }
    ConvertTo-Json -InputObject @($specs) -Depth 5 | Set-Content -Path $batchRecipe -Encoding utf8
    $batchOut = Join-Path $logDir 'cancel-stdout.json'
    $batchErr = Join-Path $logDir 'cancel-stderr.log'
    # cmd 作为宿主：PowerShell 作宿主时 Ctrl+C 会直接终止子进程，拿不到取消终态。
    # 参数经 .cmd 文件传递，避开 cmd /c 对多层引号的解析差异。
    $batchCmd = Join-Path $runDir 'cancel-run.cmd'
    @(
      '@echo off'
      "`"$Cli`" export --recipe-file `"$batchRecipe`" --out `"$outDir`" --json > `"$batchOut`" 2> `"$batchErr`""
    ) | Set-Content -Path $batchCmd -Encoding ascii
    $batchProc = Start-Process -FilePath 'cmd.exe' `
      -ArgumentList @('/s', '/c', "`"`"$batchCmd`"`"") -PassThru

    $ready = $false
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline -and -not $batchProc.HasExited) {
      $cards = Get-Items
      $done = @($cards | Where-Object { $_.status -eq 'completed' }).Count
      $alive = @($cards | Where-Object { $_.alive -eq $true }).Count
      if ($done -ge 1 -and $alive -ge 1) { $ready = $true; break }
      Start-Sleep -Milliseconds 400
    }
    $attached = $false
    $sent = $false
    if ($ready) {
      # 在独立 pwsh 中注入，避免主脚本脱离自己的控制台后丢失输出。
      $injector = Join-Path $scriptDir 'send-ctrl-c.ps1'
      $inject = Start-Process -FilePath 'pwsh' -ArgumentList @('-NoProfile', '-File', "`"$injector`"", '-TargetPid', "$($batchProc.Id)") -PassThru
      $inject.WaitForExit(30000) | Out-Null
      $sent = $inject.ExitCode -eq 0
      $attached = $sent
    }
    if (-not $batchProc.WaitForExit(120000)) { Stop-Process -Id $batchProc.Id -Force }
    $batch = $null
    if (Test-Path $batchOut) {
      try { $batch = ConvertFrom-Json (Get-Content -Raw $batchOut) } catch { $batch = $null }
    }
    $cards = Get-Items
    $doneCards = @($cards | Where-Object { $_.status -eq 'completed' }).Count
    $cancelled = $null -ne $batch -and $batch.status -eq 'cancelled'
    Add-Result 'O08 批次中途 Ctrl+C' `
      ($ready -and $sent -and $cancelled -and $cards.Count -ge 6 -and $doneCards -ge 1 -and $batch.remaining -ge 1) `
      $(if ($null -ne $batch) { 130 } else { -1 }) `
      "ready=$ready attached=$attached sent=$sent hostExit=$($batchProc.ExitCode) status=$($batch.status) 完成卡片=$doneCards 剩余=$($batch.remaining)"

    if ($batch -and $batch.batchId) {
      $resume = Run-Cli @('export', '--resume-batch', $batch.batchId, '--json')
      $resumeDoc = ConvertFrom-Json $resume.Stdout
      $products = @(Get-ChildItem -Path $outDir -Filter 'verify-cancel-*.mp4' -ErrorAction SilentlyContinue).Count
      Add-Result 'O09 批次取消后 --resume-batch' `
        ($resume.Code -eq 0 -and $resumeDoc.status -eq 'success' -and $resumeDoc.remaining -eq 0 -and $products -eq 6) `
        $resume.Code "status=$($resumeDoc.status) 剩余=$($resumeDoc.remaining) 产物=$products"
    }
    # 批次产物只用于计数核对，避免在临时目录留下数百 MB 媒体文件。
    Get-ChildItem -Path $outDir -Filter 'verify-cancel-*' -ErrorAction SilentlyContinue |
      Remove-Item -Force -ErrorAction SilentlyContinue
  }
}
finally {
  if ($script:busyProc -and -not $script:busyProc.HasExited) {
    Stop-Process -Id $script:busyProc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($restoreNeeded) {
    try {
      Remove-Item -Recurse -Force $dataRoot -ErrorAction SilentlyContinue
      Rename-Item -Path $backupRoot -NewName 'cli-tasks'
      Write-Host "已恢复原 cli-tasks：$dataRoot" -ForegroundColor DarkGray
    } catch {
      Write-Host "恢复失败，请手动把 $backupRoot 改名回 cli-tasks，并删除空目录 $dataRoot" -ForegroundColor Red
    }
  }

  $results | ConvertTo-Json -Depth 5 | Set-Content -Path $reportJson -Encoding utf8
  $lines = @('# CLI 分支验证报告', '', "- 时间：$stamp", "- 阶段：$Phase", "- CLI：$Cli", "- 临时目录：$runDir", '',
    '| 用例 | 结果 | 退出码 | 证据 |', '| --- | --- | --- | --- |')
  foreach ($item in $results) {
    $state = if ($item.state -eq 'SKIP') { '跳过' } elseif ($item.pass) { '通过' } else { '失败' }
    $lines += "| $($item.case) | $state | $($item.exitCode) | $($item.detail) |"
  }
  $lines | Set-Content -Path $reportMd -Encoding utf8

  $failed = @($results | Where-Object { -not $_.pass -and $_.state -ne 'SKIP' }).Count
  $skipped = @($results | Where-Object { $_.state -eq 'SKIP' }).Count
  Write-Host ''
  Write-Host "报告：$reportMd"
  Write-Host ("结果：{0} 通过 / {1} 失败 / {2} 跳过（共 {3}）" -f ($results.Count - $failed - $skipped), $failed, $skipped, $results.Count)
  if ($failed -gt 0) { exit 1 }
}
