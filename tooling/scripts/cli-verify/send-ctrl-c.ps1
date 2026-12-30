# CLI 回归辅助：向指定进程所在控制台注入 Ctrl+C（Windows）。
# 独立进程运行：自身先脱离并忽略 Ctrl+C，注入后直接退出，避免影响调用方的控制台。
param([Parameter(Mandatory = $true)][int]$TargetPid)

Add-Type -Namespace Win32 -Name Ctrl -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool GenerateConsoleCtrlEvent(uint evt, uint group);
'@

[Win32.Ctrl]::SetConsoleCtrlHandler([IntPtr]::Zero, $true) | Out-Null
[Win32.Ctrl]::FreeConsole() | Out-Null
$attached = [Win32.Ctrl]::AttachConsole([uint32]$TargetPid)
if (-not $attached) { exit 3 }
$sent = [Win32.Ctrl]::GenerateConsoleCtrlEvent(0, 0)
# 事件异步投递；保持忽略句柄一段时间，避免自身被未处理的 Ctrl+C 终止。
Start-Sleep -Seconds 2
[Win32.Ctrl]::FreeConsole() | Out-Null
if ($sent) { exit 0 } else { exit 4 }
