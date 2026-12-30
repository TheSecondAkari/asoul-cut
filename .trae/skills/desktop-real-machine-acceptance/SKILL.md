---
name: desktop-real-machine-acceptance
description: asoul-cut 桌面端真机验收流程（实测平台 Windows 11，PowerShell 与 ps1 脚本仅适用 Windows，macOS 仅可参考方法论需替换全部系统命令），Computer Use 操作 Tauri GUI 加后台重定向跑 CLI，ffprobe 与文本计数校验产物，截图归档并产出验收报告。当需要在 Windows 上对桌面端改动做实机功能验收、GUI 与 CLI 双端对照、或每个验证点留截图证据时调用。不要用于纯静态检查，也不要用于 DEV 回归面板批量用例（用 desktop-regression-check）。
---

# 桌面端真机验收（Computer Use + CLI + 取证）

面向 `apps/desktop-tauri`（Tauri 2 + React 17 + Vite dev 1420）功能改动后的**真机验收**：真实账号、真实网络、真实产物，每个验证点留下截图与命令证据，最终产出一份验收 md。

## 平台适用性（先读）

**本 skill 的命令、脚本、路径全部是 Windows 11 实测产物，只能在 Windows 直接执行。** Windows 专属、不可照搬到 macOS 的部分：

- `scripts/*.ps1` 两个 PowerShell 脚本（`Start-Process` 隐藏窗口、`Win32_Process` CIM 杀子进程）；PowerShell 传参规则、`$args` 保留变量坑
- 所有路径：`asoul-cut-cli.exe` / `asoul-cut.exe --cli-internal`、`D:\Program Files (x86)\ffmpeg\bin\ffprobe.exe`、`%LOCALAPPDATA%\Temp\trae\computer-use\...` 截图目录、`%APPDATA%` 持久化目录
- Computer Use 行为：终端类应用受保护不可代输入、Explorer 用 `launch_app {app:"Microsoft.Windows.Explorer"}`、foreign-child 窗口按 exe 绝对路径认 pid、WebView2 EBWebView lockfile 与沙箱冲突
- Tauri 任务工作目录的 Windows 分支与关键帧吸附等媒体行为的 Windows 实测值

**macOS 可以参考、但不能照搬的部分**（参考时必须逐项替换并重测，不得推定通过——AGENTS.md 要求双平台分别评估）：

- 可直接借鉴：验收项设计、CLI/GUI 双端对照思路、ffprobe 与 SRT/XML/ASS 量化取证方法、412 风控处置原则、缺陷修复后复验闭环、报告模板
- 必须替换：进程拉起与轮询（`sh` 后台 + `$!`/`wait` 或 `open`）、CLI 路径（无 `.exe`）、ffprobe 安装路径、截图落盘目录与归档脚本、Explorer→Finder、杀进程树（`pkill -P`/进程组）、任务目录的 macOS 分支（`~/Library/Caches/com.asoulcut.desktop.tauri/tasks/`）
- 关键帧吸附、文件名合法字符、路径长度等行为可能存在平台差异，macOS 上的时长/条数预期值要以该平台实测为准

与相邻 skill 的分工：

- 日常下载内容 → `asoul-cut-cli`
- DEV 回归面板 13 条固定用例（CDP 自动化）→ `desktop-regression-check`
- 新功能 / 改动后的端到端实机验收、GUI 交互截图、双端行为对照 → **本 skill**

## 0. 铁律（先读）

1. **所有 Shell 调用必须 `dangerouslyDisableSandbox: true`**。沙箱会拦截 WebView2 的 EBWebView lockfile / BrowserMetrics 写入，导致 dev 实例与无头 CLI 异常。
2. **终端（cmd/PowerShell/Windows Terminal）是 Computer Use 受保护应用，无法启动或代输入**。CLI 一律用 Shell 的 `Start-Process -WindowStyle Hidden -RedirectStandardOutput/Error` 后台跑并轮询 `$p.HasExited`，绝不要尝试用 computer-use 往终端敲命令。
3. **不要杀用户自己启动的 GUI dev 进程**。先 `Get-Process asoul-cut` 记下 pid；清理 CLI 残留时只杀自己 Start-Process 的 pid 及其子进程。
4. **element_id 每次重渲染后失效**。任何 click/press 前必须重新 `get_app_state` 取当次 id；禁止缓存上一轮 id 连点。
5. GUI 调用**只传 pid**（`{ pid: <n> }`），传 windowId 会报 No window found。
6. 同一验证路径（浏览器 / 原生连接 / 风控）连续两次无进展就换路径或停下记录受阻项，不反复硬撞（仓库 AGENTS.md 验证适度原则）。
7. 验收结束恢复用户原状：设置开关复位、删除验收新增的草稿/任务记录（经界面删除）、关掉自己打开的 Explorer 等窗口；**不 commit**，除非用户明确要求。

## 1. 工具链与调用姿势

### 1.1 Computer Use（GUI 操作与截图）

在 MCP `integrated_code_mode` 的 `Exec`（JS 运行时）内调用 MCP server `ide_mcp.config.ext.computer-use`：

```js
async function cu(tool_name, args) {
  return await tools.run_mcp({
    server_name: 'ide_mcp.config.ext.computer-use',
    tool_name,
    args,
  });
}
// 取状态（含可访问性树文本 + 截图）
const state = await cu('get_app_state', {
  pid: 12345,
  disableScreenshot: false,
  disableDiff: true,
});
const tree = state.content
  .filter((b) => b.type === 'text')
  .map((b) => b.text)
  .join('\n');
// 截图：Exec 末尾 image(state) 直接回显；落盘截图在系统临时目录（见 1.3）
```

常用工具：`list_apps`（找 pid，关键字 `asoul-cut.exe`）、`get_app_state`、`click`、`type_text`、`press_key`、`launch_app`（Explorer 用 `{app:"Microsoft.Windows.Explorer"}`）。

从可访问性树提取 id 的固定模式（树是带缩进的整段文本，先 trim 再正则）：

```js
const lines = tree.split('\n').map((s) => s.trim());
const line = lines.find((l) => /button "解析"/.test(l));
const id = line.match(/id=(\d+)/)[1];
await cu('click', { pid, element_id: id });
```

### 1.2 CLI（无头，后台重定向）

CLI：`apps\desktop-tauri\src-tauri\target\debug\asoul-cut-cli.exe`（console launcher，会拉起 `asoul-cut.exe --cli-internal` 无头 webview）。

优先用封装脚本（**Windows PowerShell 专用，macOS 不可执行**；自动建目录、轮询、超时连子进程一起杀、回传退出码与输出路径）：

```powershell
powershell -ExecutionPolicy Bypass -File .trae/skills/desktop-real-machine-acceptance/scripts/Run-CliHidden.ps1 `
  -Exe "D:\myProject\asoul-cut\apps\desktop-tauri\src-tauri\target\debug\asoul-cut-cli.exe" `
  -Arguments "auth;status" -OutDir ".tmp/acceptance/run" -Tag auth -TimeoutSeconds 90
```

`-Arguments` 用**分号分隔**（跨进程 `-File` 传 PowerShell 数组会被拆成位置参数）。脚本回传 `ExitCode/Stdout/Stderr`。

手写法（脚本不适用时）：`Start-Process -ArgumentList <数组> -PassThru -WindowStyle Hidden -RedirectStandardOutput <x.txt> -RedirectStandardError <x.err>`，然后 `for(...) { Start-Sleep 3; if ($p.HasExited) break }`，超时 `Stop-Process -Id $p.Id -Force` 并用 CIM 补杀子进程。

**冷启动坑（非 bug）**：CLI 首次 `auth status` 可能挂 ~90s（WebView2 冷初始化 + 杀软扫描），热启动 5–10s。首次调用超时放到 120s，不要误判为缺陷。

### 1.3 截图归档

computer-use 的截图只落在 Windows 系统临时目录（`%LOCALAPPDATA%\Temp\trae\computer-use\<yyyyMMdd>\screenshots\*.jpg`，macOS 落盘位置不同，归档脚本不通用），**必须立刻 Copy-Item 到验收目录，目标用绝对路径**。Windows 下可用封装脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .trae/skills/desktop-real-machine-acceptance/scripts/Archive-LatestScreenshot.ps1 `
  -Name "06-bug-fixed-state.jpg" `
  -DestDir "D:\myProject\asoul-cut\apps\desktop-tauri\.tmp\acceptance\screenshots"
```

编号用两位前缀（00/01…）保证阅读顺序；命名表达验证点而不是时间。

## 2. 标准验收流程

### 2.1 建工作区

`apps/desktop-tauri/.tmp/acceptance/`（不进 git），固定子目录：

- `screenshots/` 编号截图
- `outputs/<case>/` 每个 CLI 用例独立子目录，避免同名覆盖
- `run/` 或散落 `*.txt(.err)` CLI 原始输出留存

### 2.2 CLI 侧（快、可重复、先跑）

1. `auth status`：确认账号 / 大会员 / exit 0。
2. `resolve <BV> -P <n>` 与 `--json` 双形态：人类输出的提示行 + JSON 字段（用 `ConvertFrom-Json` 后按结构断言，先打印结构再写断言，别凭记忆写路径）。
3. 每类导出一个用例（完整视频 / 视频切片 / 音频切片 / 纯字幕 / 附带组合），`--out` 指到独立子目录。
4. 参数校验用例：非法组合期望 parse 阶段 exit=2（先于网络），逐条单独跑，每条超时 60s 足够。
5. recipe 文件：JSON 落盘后 `export --recipe-file`，验证 camelCase 字段、out/name 生效。

### 2.3 产物校验（不相信肉眼，全部量化）

- 媒体：`& "D:\Program Files (x86)\ffmpeg\bin\ffprobe.exe" -v error -show_entries format=duration,format_name -show_entries stream=codec_name,width,height,sample_rate,channels -of default=noprint_wrappers=1 <file>`
- SRT：总行数 + 序号块计数（`Select-String '^\d+$'`）+ 首块/末块时间码与文本，核对切片平移与截断。
- 弹幕 XML：`<d ` 标签计数；ASS：`^Dialogue:` 计数；两边条数必须一致，首末条时间都落在切片区间且已平移到 0。
- 切片规则基准：**视频切片跟关键帧吸附（实际时长 ≠ 输入时长）；音频切片跟输入时间（精确）**。附带字幕/弹幕跟随主产物同一时间基准——发现"对不齐"先判断是不是吸附，再判断是不是 bug。

### 2.4 GUI 侧（Computer Use）

1. `list_apps` 确认 dev 实例 pid（用户一般已在 Trae 终端跑 `pnpm dev:desktop`，勿动）。
2. **改了代码先等 HMR**；组件状态可疑时让用户在界面手动操作复现（用户操作也是有效验证手段，注意观察他反馈的现象）。
3. 每个交互一个 `get_app_state`（disableScreenshot:true 探路）→ 取当次 id → click → 再 `get_app_state`（带截图）确认结果。
4. 长列表是虚拟滚动时，PageDown 焦点不一定在列表上；**优先用页面自带搜索框过滤**出目标卡片。
5. 验证点覆盖：设置页开关/灰禁联动/下拉枚举、草稿卡勾选联动与禁用态、真实任务从添加到「已完成」全链路、任务行的附带产物路径与 warning。
6. GUI 真实下载选**省流量组合**（音频 480P 级 / 短视频），产物同时用 ffprobe 复核，并与 CLI 同参数产物做条数/时长对照。
7. 涉及文件目录留证：`launch_app` 开 Explorer 到 outputs，`get_app_state` 截图后归档，收尾关窗口。

### 2.5 双端对照是高价值动作

同一 BV、同一参数分别走 CLI 与 GUI，对比产物时长与 SRT/弹幕条数。CLI 正常而 GUI 异常时，沿「GUI 入参 → 共享 service 函数 → 回写状态」逐层缩小，常见根因是 GUI 层的条件分支（如按当前模式决定是否请求某清单），而非共享层。

## 3. B 站风控（412）处置

- 现象：输出「B 站限制了请求频率…请在 HH:mm:ss 后重试」，warning 而不阻断主产物。
- **history 端点（`history/seg.so?date=yyyy-MM`）频控远严于实时 seg.so**；被限后 Retry-After 是滑动窗口，连续请求会不断推后，按提示时刻等到点再试，调用间隔留 10–20s。
- **必须做对照实验定位边界**：冷却后同账号请求不含 history 的实时端点；实时成功即证明账号 / cookie / 弹幕主链路正常，受阻仅限 history 频控。
- 连续 3 次以上仍被限：停止硬撞，在验收报告记为「环境受阻（非功能缺陷）」，写清已验证的降级行为（主产物成功、warning 链路、退避时刻）与次日复验命令。
- 代码链路走查可以补位：确认端点形态、鉴权方式、去重/过滤逻辑；现行 history 接口为 cookie 鉴权，不需要 wbi 签名，不要凭经验加签名层。

## 4. 发现缺陷时

1. 先固化复现证据（截图 + 命令 + 实际/预期差异），再改代码。
2. 修复后最低验证：`tsc --noEmit` + `pnpm check:desktop`（仓库根，0 错误），再回 GUI 真机复验同一动作并截图对比。
3. 防抖动类连带问题一起想：例如「请求失败时是否用空数据覆盖了旧状态」。
4. 报告中单列「验收中发现并修复的缺陷」：现象 / 根因（带文件行号链接）/ 改动文件 / 复验证据。

## 5. 验收报告

模板见 [references/acceptance-report-template.md](./references/acceptance-report-template.md)。放在 `.tmp/acceptance/` 下，中文名可读；必须包含：环境与样本、结论总表（成功/受阻逐项）、复现命令、产物量化数据、截图索引、受阻项与待人工验收项（macOS、播放器挂载观感等如实标注）。

## 6. 高频坑速查

- PowerShell 自定义变量**禁止命名 `$args`**（自动变量），赋值不报错但函数行为异常/调用超时——用 `$argList`/`$aa`。
- `Start-Process -ArgumentList` 传数组，不要手写一整条带引号字符串。
- 截图归档、产物复制一律**绝对目标路径**；Copy-Item 目标目录先 `New-Item -Directory -Force`（先建目录再复制，顺序反了报"目录名称无效"）。
- JSON 断言：先 `ConvertFrom-Json` 后用 `Where-Object {$_.page -eq 2}` 定位分 P，数组为空时后续属性静默无输出，先打 count。
- 受保护应用清单：终端类不可控；Explorer / 记事本 / 浏览器可 launch 与操作。
- dev 窗口是 foreign-child 窗口，list_apps 里按 exe 绝对路径认 pid。
- 验收新增的 GUI 任务记录在「已完成」里，收尾用界面「清除已下载记录」（只清记录不删文件）；下载到用户 Downloads 的产物如需保留复制进 outputs，否则告知用户路径。
