# asoul-cut-cli 无头命令行实施计划

## 目标与定位

为桌面应用增加无头命令行能力，供本机脚本与 AI 调用，覆盖现有全部媒体导出场景：视频/音频/字幕、整段/切片、单 P/多 P/合集批量。CLI 与 AI skill **随绿色包分发给最终用户**（用户解压即可用，不依赖开发者环境），设置页提供 PATH 与 skill 的一键配置。登录复用桌面 GUI 的系统凭据，不做通用 ffmpeg 透传，不做终端扫码、常驻 daemon、草稿/主题/更新等 UI 状态能力。

命令面窄、配方宽：`auth status` / `resolve` / `export` / `tasks` 四条命令（`tasks` 为 2026-10-11 增补的 CLI 任务卡片管理，见「增补：CLI 任务卡片、续传与 GUI 只读合并」；其作用域仅限 CLI 自身卡片，不碰 GUI 任务）；复杂场景用 `--recipe-file` 传配方数组。

## 架构决策与演进策略（2026-10-07 与用户确认）

- **TS 业务编排是权威实现**：B 站解析/选轨/导出计划在 TS（与浏览器插件共享同一套语义，并跟随接口变化持续维护），Rust 只做能力层（HTTP/ffmpeg/文件/凭据）。不做"业务整体迁移 Rust"，避免插件与桌面双维护。
- **一期传输层 = 无头 webview**：CLI 仅在本机且已安装 GUI 的环境运行（用户确认的范围），复用现有全部链路，成本最低。
- **契约与传输解耦**：命令参数、recipe schema、NDJSON 事件、退出码是对外稳定契约，与底层传输无关。现有 [platform/](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/platform) 窄契约（download/media/filesystem/credentialStore/storage）天然是替换缝：未来若出现脱离 GUI 的运行需求（服务器/CI/NAS/其他机器），只新增一个 platform 实现（Bun 编译产物 + 无 Tauri 的 Rust stdio 能力 sidecar），CLI 命令面、recipe、skill 与用户习惯零改动。
- **迁移触发器**（出现任一才启动，当前不预付成本）：需要在无 WebView2/无 GUI 环境运行；冷启动延迟成为实际痛点；需要常驻服务/远程触发。
- 非交互契约为硬约束（自动化/AI 场景不保证 TTY）：不做交互式提示，一切输入走参数/recipe 文件，输出走 stdout/stderr 显式通道。

## Repository Research

### 业务链路全部在 TS，且与 React/DOM 解耦

- 解析：[resolveVideoInfo](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/bilibili.ts#L105)、[resolvePlayablePart](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/bilibili.ts#L178)、`resolveCollection`（合集）。
- 选轨：[matchBatchTracks](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/batchDownload.ts#L39) 已实现画质/编码/音质偏好与回退纯逻辑。
- 切片：[createExportPlan](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportPlanner.ts#L42) 要求视频切片 start/end 必须落在 sidx 边界；边界由 [resolveClipBoundaries](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/clipBoundaries.ts#L19) 解析（音频切片无此限制）。
- 执行：[exportDownloadTask](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportClip.ts#L401) 已含预检、四路下载/检查点、ffmpeg、发布原子性与取消。
- 配方重建：[restoreDownloadTaskInput](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/taskRecovery.ts#L15) 已实现"声明式配方 → 重新解析 → 刷新签名 URL → ExportPlan"。CLI recipe 与其对齐，不另造格式。
- 登录：[restoreLoginSession](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/auth/auth.ts#L153) 直接读系统凭据库（keyring），CLI 天然共享。
- 工作区/默认输出：[resolveTaskWorkspaceRoot](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/taskWorkspace.ts#L145)、`loadSettings().defaultDownloadDirectory`、Rust 侧授权根含 `Downloads/A-SOUL Cut`。

### 平台耦合点只有一个

TS 业务只依赖 [platform/download.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/platform/download.ts)、media.ts、filesystem.ts 等窄契约；Tauri 耦合集中在 [platform/tauri/ipc.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/platform/tauri/ipc.ts)。因此无头模式复用现有隐藏 webview 即可，Rust 侧 HTTP/ffmpeg/凭据能力零重写。

### 启动与窗口

- 主窗口 `visible:false`，由前端 `windowReady` 触发 show（[main.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/main.tsx)）。CLI 模式不调 `windowReady` 即可永不显示。
- release 的 [main.rs](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src-tauri/src/main.rs#L3) 是 `windows_subsystem = "windows"`，debug 是 console——决定了 Windows 需 console launcher，debug 可直接跑主程序。
- setup 中 `window::initialize`（标题栏 subclass）在 CLI 模式必须跳过。

### 路径授权

[Paths](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src-tauri/src/files/paths.rs#L11) 维护授权根，只增不隐式开放。CLI 的 `--out` 需新增 CLI 专用授权命令，仅在 CLI 模式可用，授权仍走同一套 canonical 校验。

### 打包

[package.cjs](file:///d:/myProject/asoul-cut/tooling/scripts/tauri/package.cjs) 整目录装配：Windows 产物根放 `asoul-cut-desktop-tauri.exe`（直接改名自 cargo 二进制）；macOS 产物根放 `A-SOUL Cut.app`。新增 launcher/wrapper/skill 母版均为普通随包文件，进入现有 archive/SHA 校验，无需改校验模型。

## 命令与协议设计

```
asoul-cut-cli auth status
asoul-cut-cli resolve <BV号|视频URL|合集URL> [-P,--page N] [--all-parts] [--boundaries] [--json]
asoul-cut-cli export <BV号|URL> [选项]
asoul-cut-cli export --recipe-file <plan.json>
asoul-cut-cli --help | --version
```

export 快捷选项：`-P/--page`、`-k/--kind video|audio|subtitle`（默认 video）、`--full|--clip`（默认 full）、`--start`/`--end`（接受 `SS`、`MM:SS`、`HH:MM:SS`）、`--quality <qn>`、`--height-max <2160|1080|720|480|360>`、`--video-codec h264|hevc|av1`、`--audio-codec aac|flac|ec3`、`--no-fallback`、`--subtitle-id|--subtitle-lang`、`--out <dir>`、`--name <文件名>`、`--strict-boundaries`、`--accept-disclaimer`、`--json-events`。

recipe 文件：接受单个对象或数组（批量/合集）。字段 camelCase，与 `DownloadTaskRecipe` 语义对齐：`bvid/page/kind/scope/start/end/quality/qualityId/heightMax/videoCodec/audioCodec/audioId/allowFallback/subtitleId/subtitleLang/out/name`。多任务串行执行（与 GUI 串行语义一致）。

输出协议：

- 人类模式（默认）：stdout 只输出最终结果（输出路径等，可直接重定向）；stderr 单行刷新进度条（`\r`，yt-dlp 风格：阶段、百分比、已下载/总量、速度、ETA），阶段切换（索引/下载/合并/校验）同步显示。
- 机器模式：`--json`（resolve）/`--json-events`（export）。stdout 只输出最终 JSON（resolve 一个对象；export 输出 `{results:[...]}`）；stderr 为节流（约 1 条/秒）的 NDJSON 事件：`{"type":"progress","stage","downloadedBytes","totalBytes","bytesPerSecond","etaSeconds"}`，另含阶段开始/边界吸附事件；错误时 stdout 输出错误 JSON。支持 AI 将进程放后台 tail 事件文件，无需前台长等。
- AI 中止 = kill 进程：触发现有取消链（停下载、回收 ffmpeg、清理临时分片），退出码 130。
- 边界吸附：视频切片给定时间不落在 sidx 边界时，默认吸附（start 向前、end 向后取最近边界）并在事件/结果中报告 `requested → actual`；`--strict-boundaries` 时直接报错。
- 退出码：0 成功；1 通用失败；2 参数错误；3 未登录；4 网络/限流；5 媒体处理；130 取消。

PATH 配置（设置页一键，绿色包无安装器的替代方案）：

- Windows：Rust 命令写注册表 `HKCU\Environment` 的用户 PATH（REG_EXPAND_SZ，只追加程序目录、去重、不动系统 PATH、不需提权），随后 `SendMessageTimeout(HWND_BROADCAST, WM_SETTINGCHANGE, "Environment")` 让新终端立即生效。
- macOS：按架构在 `/usr/local/bin`（Intel）或 `/opt/homebrew/bin`（Apple Silicon）创建指向 wrapper 的符号链接；不可写时回退 `~/.local/bin` 并返回"需在 shell 配置追加 PATH"的提示文案。
- 设置页新增条目"命令行入口 asoul-cut-cli"：显示状态（未配置 / 有效 / 已失效），按钮：一键配置、移除、失效后修复（绿色包整包移动会使 PATH/符号链接失效）。检测逻辑：PATH/链接是否存在 + 目标文件是否仍存在。

## AI Skill 随包分发与多工具适配（2026-10-07 确认）

行业背景（2026-10 查证）：Agent Skills（`SKILL.md` 文件夹）已是开放标准（agentskills.io，2025-12 开放，40+ 工具采用：Claude Code、Cursor、GitHub Copilot/VS Code、Codex CLI、Gemini CLI、Windsurf、Goose 等）。用户级中立目录 `~/.agents/skills/` 被 Cursor、Copilot 等读取；Claude/Codex 只读各自目录但被其他工具兼容读取。TRAE 文档化位置为项目级 `.trae/skills/`。因此**一份工具中立母版复制到 2–4 个标准目录即可覆盖绝大多数 AI 工具**。

分发内容：

- 仓库维护一份标准母版 `apps/desktop-tauri/skills/asoul-cut-cli/`：`SKILL.md`（只用规范必需的 name/description frontmatter，正文 < 500 行，工具中立，不含厂商专有字段）+ `references/cli-reference.md`（完整命令/recipe/事件/退出码手册，按需加载）+ 示例。frontmatter 的 `metadata` 写 `product/version/cliPath`，作为安装状态与版本识别标记。
- package.cjs 把 `skills/asoul-cut-cli/` 复制到产物根（Windows 与 exe 同级；macOS 与 `.app` 同级，避免用户进包查找），体积仅数 KB，不影响 zip 上限。
- Rust 解析母版位置：release Windows = `exe目录/skills/asoul-cut-cli`；macOS = `.app` 同级 `skills/asoul-cut-cli`；dev = `CARGO_MANIFEST_DIR/../skills/asoul-cut-cli`。

设置页"AI 助手集成"区（纯本地文件操作，不联网、不做市场）：

1. **检测**：扫描用户目录判断已安装的 AI 工具：`~/.agents`（中立/Cursor/Copilot）、`~/.claude`、`~/.codex`、`~/.copilot`、`~/.trae-cn`（TRAE）。
2. **一键安装**：对检测到的目标，把母版复制（不做符号链接，避免绿色包移动后断链）到其用户级 skills 目录：`~/.agents/skills/`、`~/.claude/skills/`、`~/.codex/skills/`、`~/.copilot/skills/`（Cursor 自动兼容前三目录，无需单独复制）。安装时把本机 launcher/wrapper 绝对路径替换进副本（用户未配 PATH 也能直接用）。
3. **TRAE 适配**：仅支持项目级，提供目录选择器，安装到 `<所选项目>/.trae/skills/asoul-cut-cli/`。
4. **状态/版本/移除**：按 metadata 显示每个目标"已安装同版本 / 可更新 / 未安装"；应用升级后提示更新；支持一键全部移除。
5. **兜底出口**：对不支持 skill 的工具（网页版对话类 AI）提供"导出说明文件"，经目录选择器保存独立 markdown，用户手动拖入聊天当附件。

## 架构方案

Windows console 宿主采用独立 launcher（`asoul-cut-cli.exe`，console 子系统、只链接 std），spawn 同目录主程序并透传 argv 与 stdio 句柄，主程序以 `--cli-internal` 进入无头模式。规避 GUI 子系统 `AttachConsole` 的提示符时序、管道重定向、CONOUT$ 重建等已知坑。macOS 在产物根放 shell wrapper `asoul-cut-cli`，exec `.app/Contents/MacOS/` 内二进制加 `--cli-internal`。

主程序无头链路：

1. Rust `run()` 最早期解析 `--cli-internal`，置全局 `CLI_MODE`。
2. setup：CLI 模式跳过 `window::initialize`；注册 CLI 命令；窗口保持 `visible:false`。
3. 前端 main.tsx 启动时先调 `cli_get_invocation`；CLI 模式不渲染 React、不调 `windowReady`，进入 `src/cli` 控制器。
4. 控制器：解析参数 → 恢复登录 → 复用 services 编排 → 执行前 `cli_grant_paths` 授权 out → 进度/结果经 `cli_write` 输出 → `cli_exit(code)` 退出。
5. Ctrl+C：Rust 控制台 handler emit `cli:abort` 给 webview，控制器 abort 当前任务（沿用 exportDownloadTask 的取消语义，等待文件/进程退出），以 130 退出。

## 复审补充：实施细节与边界（2026-10-07）

1. **免责声明不能绕过（合规硬约束）**：现有 disclaimerAccepted 门禁只在 React UI 层（App.tsx），CLI 绕开 UI 不等于豁免。CLI 每次执行前读 `desktop-settings-v2.disclaimerAccepted`：未接受时拒绝执行（退出码 2），stderr 打印免责声明全文与两种确认方式——在 GUI 设置中确认，或本次显式加 `--accept-disclaimer`（落盘同一设置项，与 GUI 共享）。skill 文档必须写明首次使用先确认。
2. **路径授权分两级**：`--out` 与 `--recipe-file` 的父目录授权为**进程会话级**（仅内存 roots，不写 directory-grants.json），进程退出即失效，避免 CLI 一次调用长期开放任意目录；GUI 选择器授权仍持久化。paths.rs 需区分 session roots 与 persisted roots。
3. **recipe 文件读取通道**：任意路径的 recipe 文件默认会被文件 IPC 的 PATH_DENIED 拦截。由 Rust CLI 命令读取文件内容（路径来自进程 argv，等同用户显式指定），不走受限文件 IPC；或在会话 roots 中加入其父目录。二选一，实施时取更简单者。
4. **Ctrl+C 传递机制**：Windows 下 launcher 与主程序共享同一控制台进程组，CTRL_C_EVENT 系统会广播给组内所有进程，无需 launcher 转发；launcher 只负责 wait 子进程并透传退出码。主程序 handler 第一次 Ctrl+C 走优雅取消（等待下载/ffmpeg 退出），3 秒内第二次直接终止。
5. **进度条 TTY 降级**：人类模式仅在 stderr 是 TTY 时输出 `\r` 刷新条；非 TTY（重定向/管道）降级为每阶段一行普通文本，避免进度垃圾进文件。
6. **launcher 无参数行为**：双击 `asoul-cut-cli.exe`（无参数）时打印 help 并"按任意键退出"，防止黑窗一闪；命令行无参数调用则直接输出 help 后以 2 退出。
7. **默认文件命名**：未给 `--name` 时复用现有规则——单任务 `normalizeOutputFilename(标题_P{page}_{分P标题})`；多任务 recipe 用 `batchOutputFilename` 序号模板，保证批量身份前缀不被截断。
8. **resolve 直接产出 recipe 骨架**：`resolve --all-parts --json` 的输出为每个分 P 附 `recipeCandidate`（含已选定的偏好轨道 id/trackKey 与合法字段），AI 只需改时间/目录即可写盘喂给 `export --recipe-file`，减少手工拼装与字段错误。
9. **NDJSON 事件信封带版本**：每条事件统一 `{"v":1,"type":...}`，为未来传输层迁移留兼容位。
10. **skill 内 CLI 路径策略**：已配置 PATH 时副本写命令名 `asoul-cut-cli`；未配置时写本机绝对路径。应用移动/重新配置 PATH 后，"修复"按钮同步刷新副本，避免绝对路径过期。
11. **Windows PATH 写回归格**：原 `HKCU\Environment` 的 PATH 通常是 REG_EXPAND_SZ，读改写必须保持该类型、按分号拆分、原样保留 `%USERPROFILE%` 等变量不展开，追加去重后写回。
12. **TS 引导顺序**：CLI bootstrap 必须先完成 `initializeNativeRuntime()`（runtime.os/appRoot 被 taskWorkspace 等依赖）再执行命令；cli 目录内 parse/schema/boundaries/时间解析全部写成纯函数，便于不依赖 webview 的廉价验证。
13. **杀软观察项**：未签名的 launcher 拉起另一个未签名 exe 可能被个别杀软盘问，真机验收时记录现象，不因此改变架构（主程序本就未签名分发）。

## 增补：CLI 任务卡片、续传与 GUI 只读合并（2026-10-11 与用户确认）

### 背景：现状的三个缺口

当前（初版 CLI）export 直接调 `exportDownloadTask`，但不写 GUI 的任务记录库，taskId 每次运行现生成随机 UUID：

1. **临时文件位置**与 GUI 相同（共用 `resolveTaskWorkspaceRoot`），但 CLI 中断/失败后工作目录按既有语义保留（exportClip 的 finally 只在成功时清理），成为没有任何记录指向的孤儿目录，只能手动找路径删除。
2. **无任务记录**：GUI 看不到 CLI 任务；中断后无法续传——分块检查点（downloadCheckpoint 按指纹+资源大小+范围+分块清单校验）只在同一 taskId 工作目录内生效，新 UUID 永远不命中。
3. **不可回溯**：任务信息、进度、成品路径在进程结束后无任何留痕。

### 核心决策

1. **CLI 独立卡片存储，GUI 只读合并**。CLI 每个任务一个 JSON 文件（应用数据目录下 `cli-tasks/<id>.json`，不放 private KV——文件 IPC 禁止访问 private，且 GUI 需要读取），CLI 进程独占写；GUI 只读该目录合并展示，**绝不回写** `download-tasks-v6`。原因：GUI 持久化是内存快照整包覆盖 KV（`saveDownloadTasks` 无跨进程锁），共写会互相抹掉对方记录；GUI 启动恢复还会把所有 running 记录强制改成 failed，CLI 存活时即被误判中断。
2. **CLI 是唯一控制面，GUI 是观察窗与清理入口**。暂停/继续/重试/停止对 CLI 卡片在 GUI 中**完全不渲染**（不做灰按钮，避免被理解为权限不足/功能残缺），代之以终端图标与有信息量的 hover 文案，引导回命令行操作。不做 GUI 引擎接管 CLI 任务（二期也不做：一个任务永远只有一个控制者）。
3. **作用域硬边界**：`asoul-cut-cli tasks` 及卡片存储只管理 CLI 自己产生的卡片——不读取、不列出、不删除 GUI 的 `download-tasks-v6` 记录，不碰 GUI 任务的工作目录；GUI 侧同样只能查看/清理 CLI 卡片，不修改其执行。
4. **运行中不可删**：心跳存活的任务，GUI 与 `tasks rm` 的一切写操作（删除/续传）都拒绝。删除正在写的工作目录会导致句柄占用、checkpoint 与磁盘不一致，且删卡片停不掉进程（CLI 仍可能跑完并发布成品，违背用户意图）。停止的唯一入口始终是终端 Ctrl+C。
5. **工作目录文件系统级隔离**：CLI 任务工作区为 `<workspaceRoot>/tasks/cli/<id>/`（GUI 任务仍是 `tasks/<id>/`），由 CLI 传入 `resolveTaskWorkspaceRoot(...) + /cli` 作为该任务的 workspaceRoot。作用域边界落在目录层面：任何 CLI 清理/孤儿扫描永远碰不到 GUI 目录，反之亦然；卡片 recipe 的 workspaceRoot 记录该 cli 子根。
6. **卡片不主动删除，用分页解决历史增长**（2026-10-11 确认）：completed 卡片仅 1–3 KB 元数据（工作目录成功后已删），不做任何自动 GC，历史可无限回溯；列表增长由 CLI 分页参数与 GUI 分页加载解决。paused/failed/陈旧 running 卡片对应真实临时目录，更不自动删，只能用户显式清理。
7. **任务锁文件防并发双写**：心跳能挡住跨时间的误删/误续，但挡不住"强杀后 30 秒内两个 CLI 同时 resume 同一 id"的竞态。执行（export/resume）开始时在 `cli-tasks/<id>.lock` 独占创建锁并持句柄，锁内写 pid/startedAt/heartbeatAt；正常退出（含 Ctrl+C 落盘后）释放删除。抢锁协议：锁不存在或心跳陈旧（≥30s）才可接管——陈旧锁先读元数据确认、再删除并以独占创建取得，独占创建落败方读取胜出者锁元数据（心跳新鲜）后拒绝执行；锁存在且心跳新鲜一律拒绝（退出码 6）。GUI 删除与 `tasks rm` 走同一锁+心跳判定。
8. **心跳独立计时**：解析视频、读取 sidx 索引等阶段可能长时间没有进度事件（慢网），心跳不能挂在进度回调上。建卡后立即启动 1–2 秒心跳定时器独立写 heartbeatAt，终态落盘后停止，避免无进度阶段被误判死亡。

### 卡片文件契约

路径 `<app_data>/cli-tasks/<id>.json`，单文件单任务（多 CLI 并发天然隔离，无整包锁），写入走同目录原子替换（`.next` 临时文件 + rename，与 downloadCheckpoint 同款，不留崩溃窗口）。损坏文件读取时跳过，不影响列表。

```json
{
  "version": 1,
  "origin": "cli",
  "id": "uuid",
  "batchId": "uuid 或 null（单任务为 null）",
  "batchIndex": 0,
  "status": "pending|running|paused|completed|failed",
  "createdAt": "ISO",
  "updatedAt": "ISO",
  "heartbeatAt": "ISO，运行中由独立定时器刷新；终态后不再变化",
  "title": "用于列表展示的冗余字段",
  "bvid": "BV…",
  "page": 1,
  "recipe": { "…DownloadTaskRecipe v3 全字段，workspaceRoot 指向 tasks/cli 子根…" },
  "progress": { "stage": "downloading", "message": "", "downloadedBytes": 0, "totalBytes": 0, "bytesPerSecond": 0, "etaSeconds": 0 },
  "error": null,
  "result": { "outputPath": "", "durationSeconds": 0, "sourceBytes": 0, "mediaDescription": "" }
}
```

另有两类配套文件：

- `cli-tasks/<id>.lock`：执行期任务锁（见核心决策 7），列表读取时忽略，不是卡片。
- `cli-tasks/batch-<batchId>.json`：批量清单（version、specs 原始声明式规格数组、每个位置的卡片 id 与顺序、createdAt）。批量运行在执行前一次性为全部规格预建 pending 卡片并写清单（pending 卡片此时尚无工作目录，`prepareTaskWorkingDirectory` 仍在任务真正开始时才建目录）。

- recipe 直接复用 `DownloadTaskRecipe v3`（bvid/cid/page/scope/range/qualityId/audioId/trackKey/out/workspaceRoot 等），**不含 cookie 与签名 URL**，续传时重新解析、重新拿签名 URL。
- 卡片 id 即任务工作目录 id：export 启动时先建卡（不再在 taskBuilder 里现生成 UUID 传给导出函数），工作目录 `tasks/cli/<id>/` 与卡片同生命周期，checkpoint 因此可跨进程复用。

### 生命周期与心跳

- 执行前：建卡并取得任务锁，status=pending → 解析完成转 running；人类模式终端与 NDJSON `taskStart` 事件都打印 id（批量时每任务均打印，外加 batchId）。
- 批量（recipe-file）：执行前生成 batchId、写批量清单并为全部规格预建 pending 卡片；按序执行，单项失败记录后继续（与现语义一致）；Ctrl+C 立即停止整批，当前任务落 paused，未开始的保持 pending。
- 运行中：进度随回调节流写入（约 1 条/秒）；`heartbeatAt` 由独立定时器每 1–2 秒刷新（无进度的解析/索引阶段也刷新）。
- 正常完成：completed + result（成品路径/时长/体积），工作目录由 exportClip 既有成功清理逻辑删除，释放锁。
- 首次 Ctrl+C：走既有取消链（停下载、kill ffmpeg 并等待退出），落盘 status=paused（message「命令行已中断，可续传」），释放锁，退出码 130；工作目录保留。
- 3 秒内第二次 Ctrl+C / 强杀 / 崩溃：卡片停在 running、锁文件残留，靠 **30 秒心跳超时**判死（兼容休眠唤醒与磁盘卡顿）。GUI 与 CLI 均以「status 为终态（pending 也算已结束）」或「running 且 heartbeatAt 陈旧 ≥30s」认定任务已结束。
- CLI 写卡片时若发现文件已被外部删除（用户通过 GUI/`tasks rm` 清理过陈旧卡片后，残余 CLI 进程恰又唤醒），安静失败退出，不得把卡片重新写回形成僵尸卡。

### 命令面增补（稳定契约）

```
asoul-cut-cli export --resume <id>
asoul-cut-cli export --resume-batch <batchId>
asoul-cut-cli tasks [--status pending|running|paused|completed|failed] [--limit N] [--page N] [--json]
asoul-cut-cli tasks rm <id>... [--include-output]
asoul-cut-cli tasks clean [--include-output] [--json]
```

- `export --resume <id>`：从卡片 recipe 经 `restoreDownloadTaskInput` 重新解析后重跑同一 id 的导出；轨道身份（qualityId+trackKey、audioId+trackKey）对不上直接报错，不静默换轨。心跳/锁新鲜的 running 任务拒绝续传（退出码 6）；completed 拒绝并提示成品路径。不与 `--recipe-file` 组合。续传启动后卡片回到 running 并续刷新心跳；下载阶段自动命中旧分块 checkpoint，输出重名仍由 getDestinationPath 避让。
- `export --resume-batch <batchId>`：读批量清单，按原顺序重跑该批所有未完成卡片（跳过 completed；pending/paused/failed 全部重跑，复用各自原卡片 id 与工作目录）；全部成功则退出码 0，任一失败沿用现有批量失败码。也可以对批量中的单卡单独 `--resume <id>`。
- `tasks`：列出全部 **CLI 卡片**（id、batchId、状态、心跳新鲜度 alive 标记、标题/P、进度、成品路径、工作目录），**不出现 GUI 任务**。按 updatedAt/createdAt 倒序。分页：`--page`（1 基，默认 1）、`--limit`（默认 100、上限 500，防止把超长历史灌进 AI 上下文）；`--status` 可按状态过滤（AI 查"我中断了哪些任务"的主入口）。人类模式表格输出，页脚提示「共 N 条 · 第 x/y 页 · --page/--status 翻页筛选」；`--json` 信封为 `{"v":1,"total":N,"page":x,"limit":n,"items":[...]}`，其中 running 卡片附 `alive`（心跳是否新鲜）布尔字段。
- `tasks rm <id>...`：删除卡片与对应工作目录，判定规则与 GUI 删除共用同一份 Rust 实现：
  - running 且锁/心跳新鲜：拒绝（退出码 **6 = 任务运行中，操作被拒绝**），提示去对应命令行窗口先 Ctrl+C；
  - running 心跳陈旧 / pending / paused / failed：删卡片（+批量清单内引用，清单在全部卡片删除后一并删除）+ 工作目录（复用 `removeDownloadTaskArtifacts` 语义，清理失败返回残留绝对路径）；
  - completed：默认只删卡片保留成品；`--include-output` 连成品一起删。
- `tasks clean`：对所有终态/心跳陈旧卡片批量执行上述清理（不含 completed 的成品）；心跳新鲜者跳过并在输出中列出。
- 门禁：`tasks` 子命令纯本地操作，不要求登录；仍过免责声明门禁（未接受退出码 2）。
- 退出码在原契约上增加：6 任务运行中/状态冲突（删除与续传被拒）。
- 卡片永不自动删除（核心决策 6）；想精简历史只用 `tasks rm` 显式删。

### GUI 合并展示规则（只读）

- 加载：新增只读 IPC（Rust 列目录、宽容解析、支持 status 过滤与 limit/offset），任务中心挂载期间按「窗口聚焦 + 3–5 秒轮询」刷新；与本地任务按 id 合并（两边都是 UUID，仍以 id 去重），CLI 卡片加「命令行」徽章。不引入 IPC 推送。
- **state 隔离硬约束**：CLI 卡片保存在独立 state，只在渲染层与本地任务合并，**绝不塞进 useDownloadTasks 中会被 `saveDownloadTasks` 整包持久化的 tasks state**（否则一次轮询写回就会把 CLI 卡片序列化进 GUI 的 KV）；也不参与 GUI 串行队列的忙态/添加按钮锁定判断（CLI 在跑不等于 GUI 队列在跑）。
- 分页与筛选：卡片不设上限，GUI 默认只取最新 100 张（同筛选条件下），列表底部「加载更早的 100 条」增量加载，不新增设置项；状态筛选直接复用任务中心现有「进行中/已完成/失败」tab（CLI running/pending→进行中、completed→已完成、paused/failed→失败），徽章区分来源。
- 操作矩阵（替代 TaskRow 现有条件按钮，仅对 origin=cli 卡片）：

| 卡片状态 | 可见操作 |
| --- | --- |
| running + 锁/心跳新鲜 | 打开原视频、打开临时目录；终端图标（不可点）hover「命令行任务运行中，暂停/停止请在该命令行窗口按 Ctrl+C」；删除禁用，hover 同义提示 |
| running 心跳陈旧 | 展示「命令行无响应，可能已被强制结束」；打开临时目录、删除（允许，清理陈旧残留） |
| pending / paused / failed | 打开临时目录；终端图标可点，点击复制 `asoul-cut-cli export --resume <id>`（hover「命令行任务，点击复制续传命令」）；取消并删除（确认文案沿用「已下载的临时数据将被永久删除，无法继续」） |
| completed | 打开所在目录；删除记录（只删卡片、保留成品） |

- 暂停/继续/重试/撤回待下载图标对 CLI 卡片**一律不渲染**。删除统一走带锁+心跳判活的 Rust 命令，GUI 自身不实现任何存活判定。
- GUI 代码不得 import `src/cli`（check.cjs 分层门禁已有 ui→cli 禁止，新增只读加载器放在 services/tasks 下）。

### 实现归属

- Rust：新增 `src/cli_tasks.rs`（卡片目录定位、原子写、宽容读、倒序排序+status 过滤+limit/offset、心跳判活、任务锁独占创建/陈旧接管/释放、删除共用逻辑、批量清单读写）；IPC 四类——upsert（仅 CLI_MODE 可用，CLI 写卡片/清单）、list（支持过滤分页，CLI/GUI 均可读）、acquire_lock/release_lock（仅 CLI_MODE）、delete（CLI/GUI 均可调，内部统一锁+心跳判活）；build.rs / capabilities / lib.rs 三处同步。
- TS（CLI 侧）：`cli/commands/tasks.ts`、export 生命周期接入卡片（单任务建卡；批量预建卡片+清单；独立心跳定时器；进度/终态落盘；锁的获取与释放）、parse 增加 `--resume` / `--resume-batch` 与 tasks 子命令（--status/--limit/--page）、output 打印 id/batchId、退出码 6；workspaceRoot 改用 `tasks/cli` 子根。
- TS（GUI 侧）：`services/tasks/cliTaskCards.ts`（独立 state 的只读加载/分页轮询/复制命令）、TaskRow 按 origin 分流操作、任务中心现有状态 tab 合并与「命令行」徽章、「加载更早的 100 条」。
- skill 母版 `references/cli-reference.md` 同步增补 `tasks`（分页/过滤）、`--resume`/`--resume-batch`、退出码 6 与中断续传章节。

## Files and Modules

Rust（`apps/desktop-tauri/src-tauri/`）：

- `src/cli.rs`（新）：CLI_MODE 检测与全局状态、argv/cwd 读取、`cli_get_invocation`、`cli_write`、`cli_grant_paths`、`cli_exit`、Ctrl+C handler；所有命令非 CLI 模式一律拒绝。
- `src/shell_path.rs`（新）：PATH 一键配置/移除/状态检测。Windows 读写 `HKCU\Environment`（经 windows crate 的 Registry feature，不引入新依赖）+ 广播 WM_SETTINGCHANGE；macOS 建/删符号链接（`/usr/local/bin`、`/opt/homebrew/bin`、回退 `~/.local/bin`）。供普通 IPC 命令调用（非 CLI 模式专用，设置页在 GUI 内使用）。
- `src/ai_skills.rs`（新）：定位随包 skill 母版；扫描已知 AI 工具目录返回检测/安装状态；按目标复制母版到各用户级 skills 目录（替换 cliPath、写 metadata.version）；TRAE 项目级安装路径校验；导出独立说明 markdown；移除安装。写入目录仅限白名单中的已知 skills 路径。
- `src/lib.rs`：早期 CLI 分流、注册四个 CLI 命令与 PATH/skill 管理命令、setup 跳过标题栏初始化。
- `src/files/paths.rs`：暴露一个受 CLI 模块调用的授权追加方法（复用 `resolve`/`restrict`）。
- `src/bin/asoul-cut-cli/main.rs`（新）：console launcher，候选名探测同目录 `asoul-cut-desktop-tauri.exe`（release/debug 同名），透传参数与句柄、退出码。
- `Cargo.toml`：新增 `[[bin]]`（不链接 lib、不引 tauri）；Windows features 增加 `Win32_System_Registry`。
- `build.rs`、`capabilities/default.json`：新增命令的 ACL 三处同步（权限文件自动生成）。
- `tooling/scripts/tauri/package.cjs`：Windows 复制 `asoul-cut-cli.exe` 到产物根；macOS 生成 shell wrapper 到产物根；双平台复制 `skills/asoul-cut-cli/` 母版到产物根。
- `skills/asoul-cut-cli/`（新，仓库内）：`SKILL.md`（agentskills.io 规范、工具中立）+ `references/cli-reference.md` + 示例，作为随包分发母版。

TS（`apps/desktop-tauri/src/`）：

- `cli/parse.ts`（新）：零依赖参数解析、时间字符串解析、help/version 文本。
- `cli/schema.ts`（新）：CLI recipe 类型与校验（结构对齐 DownloadTaskRecipe，不含签名 URL/cookie）。
- `cli/commands/auth.ts`、`resolve.ts`、`export.ts`（新）：命令实现。
- `cli/runner.ts`、`cli/output.ts`、`cli/bootstrap.ts`（新）：串行调度、人类可读进度条（stderr `\r` 刷新）/JSON 事件双输出、终止码映射、无头入口。
- `cli/boundaries.ts`（新）：sidx 边界吸附（默认就近、strict 报错）。
- `platform/cli.ts`（新）：`cli_*` IPC 窄封装与 abort 事件订阅（走现有 ipc.ts 模式，过 AST 对账）。
- `main.tsx`：启动先探测 CLI 模式并分流。
- `ui/components/settings/SettingsView.tsx`（及配套小组件）：新增"命令行入口"与"AI 助手集成"两个条目，展示 PATH 与各 AI 工具 skill 的状态，提供配置/修复/移除、TRAE 项目目录选择、说明文件导出按钮，分别调用 PATH 与 skill 管理 IPC。
- 复用不改：services/bilibili、export、tasks、auth、settings 全部既有模块。

门禁与文档：

- `tooling/scripts/tauri/check.cjs`：分层规则加入 `cli`（可依赖 services/platform，禁止依赖 ui 与直接 import `@tauri-apps/api`；ui 禁止依赖 cli），把传输替换缝固化为门禁；IPC 注册/授权/调用对账自动覆盖新命令。
- `apps/desktop-tauri/AGENTS.md`：CLI 小节（模式、协议、安全语义、wrapper/skill 打包、待验项）。
- `apps/desktop-tauri/README.md`：CLI 用法与设置页一键配置说明。
- 仓库 `.trae/skills/asoul-cut-cli/`：从随包母版复制一份供本仓库 AI 使用（开发时同步，或直接引用母版）。

## Implementation Steps

1. Rust：`cli.rs` 模式检测、状态与四个命令；lib.rs 分流与 setup 跳过标题栏；build.rs/capabilities/权限三处同步。
2. Rust：Windows Ctrl+C handler + `cli:abort` 事件；stdio 写入同步 flush；`cli_exit` 保证 flush 后退出。
3. TS：`platform/cli.ts` 封装；main.tsx 无头分流（最小冒烟：输出一行 JSON 后退出）。
4. Rust：console launcher bin；debug 下验证 `cargo run --bin asoul-cut-cli` 与直接主程序 `--cli-internal` 两条路径。
5. TS：参数解析、help、auth status、退出码。
6. TS：resolve（视频/分 P/合集、qualities/audioTracks/subtitles、`--boundaries`、`--json`）。
7. TS：export 快捷模式（偏好选轨、边界吸附、默认命名/目录/工作区、授权、人类进度条与 NDJSON 事件、取消、结果 JSON）。
8. TS：export recipe-file（单对象/数组、串行、批量结果汇总）。
9. Rust：`shell_path.rs` PATH 配置/移除/检测（Windows 注册表+广播，macOS 符号链接）；设置页"命令行入口"条目与按钮。
10. 编写 skill 母版（SKILL.md + references）；Rust `ai_skills.rs` 检测/安装/移除/导出；设置页"AI 助手集成"区（含 TRAE 项目选择器）。
11. 打包：package.cjs 接入 Windows launcher、macOS wrapper 与 skill 母版目录；本机绿色包验证双入口与包内 skill。
12. check.cjs 分层/对账规则更新；`pnpm check:desktop` 全绿；cargo 单测保持通过。
13. Windows 真机媒体矩阵：完整视频/切片视频/完整音频/切片音频/字幕 + 批量 + 管道重定向 + 人类进度条 + 未登录 + Ctrl+C 清理 + PATH 配置后新终端生效 + skill 一键安装到各标准目录并被 AI 工具识别。
14. 文档（AGENTS.md/README）；仓库 `.trae/skills/` 同步母版副本。
15. 用一个真实 AI 切片任务走通 skill：resolve --boundaries → export（TRAE 内验证；Claude/Cursor 兼容性以文件落位正确性为准，真机不做强制门禁）。
16. CLI 任务卡片：Rust `src/cli_tasks.rs`（目录定位、原子写、宽容读、排序/过滤/分页、心跳判活、任务锁与陈旧接管、删除共用逻辑、批量清单）与四类 IPC（upsert/acquire_lock/release_lock 限 CLI_MODE；list/delete 双模式），build.rs/capabilities/lib.rs 三处同步。
17. TS（CLI 侧）：workspaceRoot 切到 `tasks/cli` 子根；单任务建卡、批量预建 pending 卡片+清单并以卡片 id 作为工作目录 id；独立心跳定时器；Ctrl+C 落 paused、完成落 completed、锁释放；`export --resume <id>` 与 `--resume-batch <batchId>`（锁/心跳新鲜、completed 拒绝，退出码 6）；`tasks`（--status/--limit/--page/--json）、`tasks rm`、`tasks clean`（--include-output）；终端与 NDJSON taskStart 打印 id/batchId。
18. TS（GUI 侧）：`services/tasks/cliTaskCards.ts` 独立 state 只读加载器（聚焦 + 3–5 秒轮询、分页）；任务中心现有状态 tab 合并 CLI 卡片与「命令行」徽章、增量加载更早卡片；TaskRow 按 origin 分流（不渲染暂停/继续/重试；终端图标 hover 指引与复制 resume；删除走带锁+心跳判活的同一 Rust 命令）。
19. 真机矩阵与文档：GUI 开/关 × CLI 正常完成 / Ctrl+C / 强杀 / 两个 CLI 并发（含双 resume 竞态只有一个抢到锁）；批量中断 + resume-batch 跳过 completed 续跑剩余；单任务 resume 命中旧分块；`tasks` 分页/过滤、`tasks rm`/`clean` 与 GUI 删除对活任务一致拒绝、对陈旧卡片可清；CLI 工作目录与 GUI 在 `tasks/` 下互不干扰；卡片不写入 `download-tasks-v6`、GUI 重启不篡改 CLI 卡片；`pnpm check:desktop` 与 cargo 单测全绿；skill references 增补 tasks/--resume/--resume-batch/退出码 6。

## Dependencies and Considerations

- 不新增任何 npm/crate 第三方依赖（参数解析手写；launcher 只用 std；注册表用现有 windows crate feature）。
- 四个 `cli_*` 命令以全局 CLI_MODE 为硬门禁，webview 远程内容无法自行进入无头模式。
- `ai_skills.rs` 只允许写入白名单内的已知 skills 目录与用户经选择器显式授予的 TRAE 项目目录；母版不含 cookie/签名 URL，安装副本只多一个本机 cliPath。
- skill 内容与 CLI 契约同源：references 详细手册随命令契约一起评审修改，避免说明与实现漂移；metadata.version 用于升级后提示用户重新安装。
- CLI 模式 CSP 与 GUI 相同；recipe/输出均不含 cookie 与签名 URL（每任务执行时重新解析）。
- 与 GUI 可同时运行（无双实例插件）；同目录输出由既有 getDestinationPath 避让；凭据共享只读。
- macOS wrapper 在 ad-hoc 签名 zip 下随包分发；Intel 真机与 wrapper 执行位列入待验。
- dev 无头调试：debug 主程序自带 console，可直接 `--cli-internal` 跑；走 launcher 需 vite dev server 在 1420。
- 不做安装器：PATH 与 skill 配置均为设置页内的用户可撤销操作；AI 即使在未配置 PATH 时也可经 skill 内的绝对路径调用。

## Validation

- `pnpm check:desktop`（typecheck/Vite、cargo clippy、AST 分层、IPC 对账、文档链接）。
- `cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml --lib`。
- Windows 真机：launcher 直跑、cmd/PowerShell 管道与重定向（`--json > file`）、5 类媒体任务、多任务 recipe、未登录 3 码、错误参数 2 码、Ctrl+C 后工作区清理与 130 码、绿色包内运行、PATH 一键配置后新终端直接敲 `asoul-cut-cli`、移动绿色包后状态显示失效并可修复/移除。
- skill 安装验证：设置页检测到的各目标目录正确落位（`~/.agents/skills/`、`~/.claude/skills/`、`~/.codex/skills/`、`~/.copilot/skills/`），副本含本机绝对路径与版本标记；重复安装幂等、移除干净、升级显示"可更新"；TRAE 项目级安装到所选目录；导出 markdown 可独立阅读。
- macOS：构建通过 + wrapper 与 skill 目录生成检查；符号链接 PATH 与 skill 安装逻辑随构建走通；真机运行记为待验（同现有发布验收约定）。
- CLI 任务卡片（增补章节）：`tasks` 只列 CLI 卡片、绝不出现 GUI 任务，分页（默认 100、上限 500、page 1 基）与 `--status` 过滤、JSON 信封 total/page/limit/items+alive 正确；GUI 开/关 × CLI 完成/Ctrl+C（paused）/强杀（running 心跳陈旧、锁残留可接管）/双 CLI 并发 resume 竞态仅一个抢锁成功；批量预建 pending 卡片，中断后 resume-batch 跳过 completed；resume 复用 `tasks/cli/<id>` 工作目录并命中分块检查点，且 CLI 与 GUI 工作目录互不串扰；活任务在 GUI 与 `tasks rm` 两处均被拒绝（退出码 6）；completed 删除默认保留成品、`--include-output` 连删；卡片永不自动删除；GUI 轮询期间 CLI 卡片不进 GUI 的 KV、不被覆盖或改状态、不影响 GUI 添加按钮忙态。

### 验收记录：CLI 任务卡链路（2026-10-11，Windows 11 真机，自动 + 手动）

上述任务卡章节与步骤 19 矩阵全部通过：`pnpm check:desktop` 退出码 0、cargo test 7 passed；真实导出 exit 0、NDJSON 七阶段齐全、卡片落盘、与 GUI KV/工作区双隔离、resume 秒级复用旧分块；下载中 `taskkill /F` 后卡停留 running + `.lock` 残留，心跳新鲜时 rm 返回 exit 6 busy:true，30 秒判死后 list 显示已中断，`--resume` 自动挪走陈旧锁接管并秒级续跑完成；Ctrl+C 落 paused 与双 CLI 并发抢锁（仅一个成功）手动通过；`--resume-batch` 跳过 completed、resume 已完成卡/未知批次 exit 1；分页与参数边界（--limit 2、--page 3、--limit 501 exit 2、status 过滤）正确；GUI 与 `tasks rm` 对活任务一致拒绝；卡片删除默认保留成品、`--include-output` 连删；卡片执行中被删安静中止。

验收期修复并复验：① Rust 删除侧误把 `recipe.workspaceRoot`（`tasks/cli` 命名空间根，与 GUI recipe 同义）当作每任务目录做"末级==id"形态校验，改为先校验末级 `cli` 再 join id；② `tasks rm/clean --include-output` 是独立进程，export 时对 `--out` 父目录的会话授权已随旧进程消失，删除前需按卡片 `result.outputPath` 重新会话授权，否则自定义输出目录成品报 PATH_DENIED；③ 终端 list/rm/clean 与 GUI 的任务/批次 id 统一展示完整 UUID（短 id 无法用于 resume/--resume-batch，属误导）。

仍待验（按发布验收约定，不在 Windows 11 门禁内）：macOS wrapper 执行位/符号链接真机；杀软对未签名 launcher 的提示（发版观察项）。

## Risks

- 无头传输被"焊死"导致未来迁移成本高：约束 CLI 代码只依赖 services 与 platform 窄契约，不直接 import `@tauri-apps/api` 或 ui；check.cjs 分层规则固化该边界。迁移时仅替换 platform 实现，业务零改。
- 隐藏 WKWebView/WebView2 中 async/invoke 时序：现有启动本就先在隐藏窗口完成 invoke，风险低；若 macOS 隐藏窗口暂停执行，回退为创建离屏窗口（屏幕外坐标）而非 show。
- launcher 继承句柄在 release GUI 子系统下 stdio 可能为空句柄：步骤 4 早期实测；失败则在主程序内对继承的管道句柄做 GetStdHandle 重建（仅管道路径，不做 AttachConsole）。
- 边界吸附可能产出与 AI 预期略有出入的时间：结果 JSON 明确回显 actual 区间，strict 模式可精确控制。
- 批量 recipe 过长导致命令行/文件问题：走文件而非命令行；任务数上限与 GUI 一致（仅做基本校验，不另设产品逻辑）。
- 各家 AI 工具的 skills 目录约定未来可能变化：母版只依赖 agentskills.io 开放规范（中立的 `.agents/skills/`），厂商目录清单在 Rust 侧做成数据而非硬编码逻辑；未检测到的工具永远有"导出说明文件"兜底，不影响 CLI 本体交付。
