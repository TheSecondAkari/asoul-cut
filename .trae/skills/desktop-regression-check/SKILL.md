---
name: 'desktop-regression-check'
description: 'asoul-cut 桌面端开发回归面板（DevRegression）实机验证流程：CDP 重载→定位用例行执行→轮询状态→ffprobe 核对时长→清理产物。当需要在 Windows dev 窗口验证媒体导出链路（AAC/FLAC/EC-3、切片、abort 清理、批量）时调用。'
---

# 桌面端开发回归实机验证（Windows）

适用于 `apps/desktop-tauri`（Tauri 2 + React）改动业务代码后的媒体链路回归。回归面板仅 DEV 渲染（`src/ui/DevRegression.tsx`），13 条用例复用正式解析与任务队列，没有任何测试专用下载逻辑。

## 0. 环境与前置事实

- 启动（在仓库根，PowerShell 7+，必须 `dangerouslyDisableSandbox: true`）：

  ```powershell
  $env:NODE_OPTIONS='--use-system-ca'
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
  pnpm dev:desktop
  ```

  Vite 1420 + CDP 9222；需登录 B 站（hifi/dolby 用例依赖大会员）。

- CDP 探针：`node tooling/scripts/cdp-desktop-probe.cjs eval "<js>" | click "<文本>"`（仓库根执行）。所有探针/Shell 调用都要 `dangerouslyDisableSandbox: true`。
- 全局 ffprobe：`D:\Program Files (x86)\ffmpeg\bin\ffprobe.exe`（仅开发校验，不进安装包）。
- 样本：free `BV1rR4y157pq-P2`（多 P 必须带 `-P2`；P1 只有 5s 封面会跳过）、hifi `BV1ky4y1Z7bx`（1080P + FLAC，大流量）、dolby `BV1aM9rBqETq`（EC-3 5.1）。
- 默认输出目录：仓库内 `apps/desktop-tauri/.tmp/dev-test/`（仅存放成品）；面板手动选择目录后以界面显示路径为准。
- 任务工作目录与输出目录无关：dev（Windows）固定在仓库内 `apps/desktop-tauri/.tmp/cache/tasks/<uuid>/`；release 的 Windows 默认 `<解压目录>\cache\tasks\<uuid>\`（Program Files 等不可写位置回退 `%LOCALAPPDATA%\com.asoulcut.desktop.tauri\tasks\`），macOS 固定 `~/Library/Caches/com.asoulcut.desktop.tauri/tasks/`；设置页自定义临时目录时改在该基目录的同名命名空间下。
- dev 模式持久化由 Rust 私有 KV 写入系统应用数据目录（Windows 为 `%APPDATA%\com.asoulcut.desktop.tauri\`），不写工程目录：包含 `download-tasks-v6`、`desktop-settings-v2`；回归行状态从带 `context` 的任务记录恢复。
- 改了业务代码必须 `pnpm check:desktop`（0 错误才继续）+ 窗口真实操作；构建检查不能代替页面验证。

## 1. 标准流程

1. **重载**：`eval "location.reload()"` 后 `Start-Sleep 6`，再 `click "开发回归"`，sleep 1–2。
2. **执行单行**（行定位用 `strong` 文案，按钮在祖父节点）：

   ```js
   (() => {
     const s = Array.from(document.querySelectorAll('strong')).find((e) =>
       e.textContent.includes('切片视频 480P')
     );
     if (!s) return 'UNMOUNTED';
     s.parentElement.parentElement.querySelector('button').click();
     return 'clicked';
   })();
   ```

   批量按钮文案是「执行全部用例」（精确匹配 textContent），勾选批量是「执行勾选用例（N）」。

3. **轮询行状态**（组件重挂载会丢内存行态，任务中心/存储才是真相）：读行 `innerText` 判定 `解析配置中 / 排队中 / 下载… / 合成… / ✅ / 已跳过 / 执行失败`，4s 一轮，设上限。
4. **批量中断分两级，勿混用**：
   - 「停止批量执行」（红色，软停）：只停止后续入队，已入队任务继续跑完、产物保留；间隔中点停止 100ms 内生效，导航随即解锁。验证"停止后不再入队"时，停止后等 20s（跨越多轮 1s 间隔）复查清理计数不增长。
   - 「清理回归任务与产物（N）」（急停）：确认后停止入队 + abort 全部带回归 `context` 的任务 + 删产物。
   - 单条解析、批量编排（含间隔）和清理期间，侧边栏其他三个导航及登录/退出入口均锁定；这是防组件卸载继续入队和批次鉴权变化的约束，CDP 可读按钮 `disabled` 验证。
5. **ffprobe 核对**（DEV 容差 max(2s, 计划时长 ×0.002)）：

   ```powershell
   & 'D:\Program Files (x86)\ffmpeg\bin\ffprobe.exe' -v error `
     -show_entries stream=codec_name,codec_type,width,height,sample_rate,channels `
     -show_entries format=duration,size -of default=noprint_wrappers=1 <文件>
   ```

   计划时间范围到「下载任务」页对应任务 innerText 里的 `\d+\.\d+s - \d+\.\d+s` 核对。

6. **清理**：回归面板「清理回归任务与产物（N）」并确认。它只按任务 `context.namespace/caseId` 识别回归任务，文件名前缀仅作为成品路径的二次校验；运行中任务先 abort 并等执行链 finally，再读取最新结果删除成品和工作目录。等待 10s 仍未退出时保留任务记录和目录并提示重试，不冒险删除仍可能写入的目录。清理会提升代际，正在解析的用例与批量循环放弃后续入队。注意清理是异步的，刚点完数秒内目录可能还有工作目录，间隔 5s 复查到空为准。
7. **收尾**：确认回归目录为空、任务中心计数全 0（按钮文案 `全部0/待下载0/下载中0/已下载0/失败0`）、无 `ffmpeg` 残留进程。非 devreg 前缀的历史任务用任务中心「清除已下载记录」处理（只清记录不删文件）。

## 2. 固定预期（切片规则）

- 视频切片：第 7–25 个 sidx 片段（1-based，不足 25 片段 → 「已跳过：该用例视频时长不支持」）。free P2 480P 实测 30.0–125.0s / 产物约 95.0s。
- 音频切片：27–95s（68s，源时长 < 94.95s 跳过）。
- EC-3 完整音频：eac3/5.1/约 1024kbps；EC-3 切片产物 AAC/EC-3 均为 68s。
- 视频模式强制 AAC 音轨；纯音频才放行 FLAC/EC-3。

## 3. 易错点

- PowerShell 传多行 JS：用 `node --input-type=module -e @' ... '@` 单引号 here-string，结尾先 `.TrimEnd().TrimEnd(';')`（探针表达式末尾不能有 `;`）；单行 `-e` 字符串内不要混引号。
- `BV号-P2` 后缀由 `parseVideoReference` 支持（`-`/`_`/`/` 分隔，大小写 P 均可）；URL 形式仍只认 `?p=`。
- abort 已由 `useDownloadTasks.remove` 经 Tauri `cancel_job` 处理：Rust 取消 HTTP 下载并以 Job Object（Windows）/进程组（macOS）终止整棵 ffmpeg 进程树，不要另建杀进程逻辑。
- 清理后必须再等 20–30s 复查目录，确认没有后台继续落盘（旧缺陷特征：记录删了但下载/ffmpeg 还在写）。
- 临时探针脚本用完即删，不写入产品源码目录；产物只落面板显示的回归目录。
