# 桌面端迁移 Tauri 2 - 验收策略

## 目的

本文件控制迁移过程中的验证投入。原则是先连续完成最终架构，再集中执行一次真实用户链路验收；不为中间任务搭建临时 curl 版本，也不在每个小任务中重复完整媒体矩阵。

## 验证分层

### 1. 实现期快速验证

每个任务只验证本次改动直接覆盖的能力：

- TypeScript 改动：相关 typecheck；涉及打包边界时再执行 Vite build。
- Rust 改动：对应 crate 的 `cargo check`；纯逻辑有明确边界时补少量单元测试。
- IPC/平台改动：运行一个最小真实调用，确认参数、返回值、错误和取消链路。
- UI 改动：确认主页面可打开、关键按钮可操作、无明显布局遮挡；不要求每次遍历全部页面。
- 下载/媒体改动：优先使用受控响应或本地短样本验证数据流和 ffmpeg；真实 B 站媒体任务只在最终验收执行，不在每次改动后跑 13 条 DEV 用例。

同一验证路径因权限、浏览器连接、网络、系统弹窗或设备缺失连续尝试两次仍无进展时：

1. 停止继续搭建临时测试设施。
2. 记录已完成实现、阻碍、复现步骤和未验证风险。
3. 继续其他不受影响的任务。
4. 在最终验收或对应平台真机上统一补验。

### 2. 实施检查点

实施检查点只验证当前模块是否足以支撑后续开发，不形成中间发布版本：

- **窗口门禁（已通过）**：Windows 11 自绘标题栏采用 `custom` 方案，保留 `native`/`compat` 回退。
- **工程骨架**：macOS 与 Windows dev 均能启动，前端可渲染，Rust IPC 可完成一次往返。
- **平台能力**：目录选择、应用数据读写、凭据写读删、固定工具启动各抽一条真实路径。
- **下载与媒体能力**：Rust 下载器用受控小响应确认直落盘与取消，ffmpeg 用本地短样本确认处理能力；不提前重复最终真实链路。
- **打包能力**：Windows zip 与 macOS universal `.app` 能从干净输出目录生成并启动。

检查点失败时只修复能阻断后续工作的缺陷；压力、兼容性边角和非当前平台问题进入待验清单。

### 3. 最终真实用户链路验收

Task 1–11 全部完成后，以用户实际操作顺序统一验收一次，不按内部模块或下载实现逐项重复测试。

#### 链路 A：首次启动与设置

1. 从 release 包启动。
2. 完成声明确认。
3. 选择下载目录和临时目录。
4. 修改下载偏好并重启，确认设置仍存在。
5. 应用预设主题并导入一张本地主题图片，重启后确认可恢复。

#### 链路 B：匿名下载

1. 输入一个公开 BV 或视频链接。
2. 解析并生成待下载卡片，确认不会自动开始。
3. 选择 H.264 + AAC 的代表性完整或切片任务。
4. 显式开始，确认产物存在且可播放。

#### 链路 C：登录与高规格媒体

1. 扫码登录并重启应用，确认凭据恢复。
2. 选择一个真实下发 FLAC 或 EC-3 的样本。
3. 完成一个视频或纯音频任务。
4. 用开发态 ffprobe 核对容器、轨道和大致时长。

不要求在本链路中执行 H.264/HEVC/AV1 与 AAC/FLAC/EC-3 的完整笛卡尔积；完整 13 条 DEV 回归只在准备正式发布或媒体实现发生系统性变化时执行。

#### 链路 D：任务生命周期

1. 启动一个可观察到多分块进度的任务。
2. 暂停后确认任务和检查点保留。
3. 继续后确认重新解析 URL 并复用合法分块。
4. 再启动一个任务并取消，确认 Rust 下载任务停止，工作区和记录被清理，ffmpeg 子进程无残留。

#### 链路 E：批量与异常

1. 添加一个多 P 或合集，选择少量条目。
2. 确认元数据请求串行且以上次结束时间为基准间隔至少 1000ms。
3. 批量开始并确认成功项顺序与输出目录。
4. 人为制造一个可恢复错误，确认其他任务行为符合现版语义。

#### 链路 F：窗口与平台

- **Windows 11**：8 向缩放、拖顶/边/角、Win+方向键、Snap Layouts 悬停、双击标题栏、最大化态拖下、150% DPI、双屏、关闭运行中任务。
- **macOS**：原生红绿灯、拖动、缩放、全屏、退出全屏、关闭运行中任务；确认没有第二套 HTML 窗口按钮。

#### 链路 G：发布包

- Windows zip 解压后直接运行；WebView2 缺失说明和手动 bootstrapper 可用。
- macOS universal `.app` 同时包含 arm64/x86_64 slice，嵌套 ffmpeg 与 app 已按既定策略签名；验证解压、quarantine/Gatekeeper 提示和一条媒体任务。
- 两包均不包含 curl、ffprobe、DEV 面板代码、用户数据、Node 或无关架构资源。
- SHA256SUMS 与包内容一致；更新清单 dry-run 不会把 Neutralino 客户端导向不兼容的 Tauri 包。

## 延后到发布前的专项

以下项目不阻塞日常迁移，统一进入发布前验收：

- GB 级文件、长时间限速、长时间断网和跨签名 URL 有效期。
- 所有 H.264/HEVC/AV1 与 AAC/FLAC/EC-3 可用组合。
- UNC、盘符根、极限长路径、外置卷和低磁盘空间。
- Windows 杀毒软件占用、SmartScreen、无预装工具的干净机器。
- macOS 浏览器下载后的完整 Gatekeeper 流程及 Intel 真机。

出现有证据的数据损坏、凭据泄漏、任意命令执行、取消后持续写盘或错误覆盖用户文件时，仍必须立即修复，不能作为普通待验项延后。

## 结果记录

每轮验收只记录以下字段：

| 字段 | 说明 |
| --- | --- |
| 日期与版本 | 应用版本、Tauri/Cargo 锁定版本 |
| 平台 | OS、架构、关键运行时版本 |
| 链路 | A-G 或具体快速验证项 |
| 结果 | `通过` / `失败` / `阻塞` / `待验` |
| 证据 | 命令、简短日志、截图或产物路径 |
| 后续 | 缺陷编号或发布前待验项 |

判定规则：

- 核心用户链路失败或数据安全问题：阻塞切换。已通过的自绘标题栏若后续回归且无法稳定修复，只触发原生标题栏回退，不取消 Tauri 迁移。
- 环境不可用且实现无反证：标记阻塞或待验，不宣称通过。
- 压力和边角场景未执行：进入发布前待验，不反复消耗实现阶段时间。
- 完整迁移验收通过后可决定切换默认入口；Neutralino 源码默认无限期保留，只有用户未来明确要求时才删除。

## 当前验收记录

| 日期与版本 | 平台 | 链路 | 结果 | 证据 | 后续 |
| --- | --- | --- | --- | --- | --- |
| 2026-09-24 / Tauri 2.11.5 | Windows 11 x64 | AC-0、窗口门禁 | 通过 | 用户完成真机操作验证；实现与操作约束见 `apps/desktop-tauri/README.md` | 采用 `custom` 自绘标题栏进入正式迁移；保留 `native`/`compat` 回退 |
| 2026-09-24 / 0.2.0 | macOS arm64 | Task 1–3 编译与边界 | 通过 | 正式 UI typecheck、Vite build；cargo check（含 window-state 2.4.1）；SDK 扫描仅命中 platform/tauri | 结构整理与 Rust 业务命令继续实施 |
| 2026-09-24 / 0.2.0 | macOS / Windows | 正式 UI、窗口及原生 IPC smoke | 待验 | 当前只完成编译；不继承 PoC/Neutralino 业务验证结论 | 平台命令接通后执行一次启动与窗口 smoke |
| 2026-09-24 / 0.2.0 | macOS arm64 | Task 3–6 与 Task 8 部分实现检查 | 通过 | 业务域目录引用 typecheck/Vite build；文件/路径授权/KV/凭据/进程树/媒体 argv cargo check | HTTP 下载器继续实施；编译不代表原生行为通过 |
| 2026-09-24 / 0.2.0 | macOS / Windows | 新文件、凭据、FFmpeg 与流式传输 IPC | 待验 | 命令与 main 窗口权限已注册；尚未执行新壳调用及实际产物验证 | Task 8 本地媒体 smoke；Task 12 双平台真实路径、凭据弹窗、取消与重启恢复 |
| 2026-09-24 / 0.2.0 | macOS arm64 | Rust HTTP 传输与纯校验 | 通过 | 3 条本地测试：白名单/Range/Retry-After、错误范围保护旧前缀、取消停止写盘/续传字节一致；cargo check/typecheck | 四路完整任务、TLS/系统代理与窗口 IPC 待真机 |
| 2026-09-24 / 0.2.0 | macOS arm64 | Rust 媒体内核 smoke | 通过 | 自制 2 秒 AAC/MP4 经生产 FLAC argv 转码，中文/空格路径发布，ffprobe 时长及进程取消通过 | 未包含完整 UI/队列；Windows、跨卷与真实媒体集中补验 |
| 2026-09-24 / 0.2.0 | macOS arm64 | Task 9–11 编译/边界/纯逻辑 | 通过 | typecheck/Vite、cargo check/clippy --all-targets -D warnings；89 模块无运行时循环；39 IPC 对账；注入越界返回 1；4 Rust 测试与更新清单 smoke | 不替代原生 IPC 与真实下载 |
| 2026-09-24 / 0.2.0 | macOS universal | G：包结构/签名/解压 | 通过 | `pnpm build:desktop-tauri`；双架构 app/FFmpeg，ZIP mode/内容 hash，解压后 deep/strict 签名验证；随包 FFmpeg -version | Finder 启动、Gatekeeper、Intel 实机与真实媒体待验 |
| 2026-09-24 / 0.2.0 | macOS universal | G：更新发布局部 dry-run | 通过 | `release --dry-run --platform darwin-universal`；独立 channel=tauri/update-tauri.json/tauri-v 标签、真实包 SHA256 | 没有访问发布 API；Windows 包汇集后再跑完整 dry-run |
| 2026-09-24 / 0.2.0 | 当前 Mac | 旧版/插件零伤害检查 | 通过 | 插件 build/check、旧桌面 check 退出 0；文档失效密钥链接修复后 22 份链接检查通过；未修改旧版/插件业务 | 未使用 Git，结论基于本轮写入范围与检查结果 |
| 2026-09-24 / 0.2.0 | macOS arm64 | A–F：原生 UI、目录/凭据、真实用户任务 | 阻塞 | 已有 agent 启动 WebKit 写入权限失败记录；遵循两次受阻即停止，不绕过沙箱或改产品 | 在用户本机终端启动后按 A–F 各走一次 |
| 2026-09-24 / 0.2.0 | Windows 11 x64 | 正式业务 A–G | 待验 | 当前会话没有 Windows 原生主机；仅 Task 0 窗口门禁由用户确认通过 | Windows 原生 build/check、至少一条登录媒体任务及目录前缀/取消/恢复 |
| 2026-09-24 / 0.2.0 | macOS / Windows | AC-12 体积/启动/CPU/RSS | 待验 | 当前 Mac ZIP 19.55 MiB；没有同版本同机旧包或下载期采样；Windows 包未构建 | 不给通过评分，不把历史异版本包体积作同机基线 |

### 当前可交付产物与补验入口

Mac 包：`apps/desktop-tauri/release/artifacts/darwin-universal/asoul-cut-tauri-mac-universal-0.2.0.zip`，
旁边有可直接打开的 `A-SOUL Cut.app`、SHA256SUMS.txt 与 build-info.json。
本次 ZIP SHA256：`81ec0bb07bcd5bdb17d87d438c075ff03efa403b5f1e8e75426e2f7adb561a51`。
这些是忽略的本机构建产物，不作为源码入库。

- Mac 在本机终端执行 `pnpm dev:desktop-tauri`，或打开上述 app，按 A–F 记录一次真实链路；扫码由用户本人完成。
- Windows 11 原生环境执行 `pnpm install --frozen-lockfile`、`pnpm check:desktop-tauri`、`pnpm build:desktop-tauri`；产物在 `release/artifacts/win-x64`。优先验证本地盘符目录选择、登录下载、暂停/继续/取消、运行中关闭和窗口抽查。
- 双平台产物目录汇集后执行 `pnpm --filter asoul-cut-desktop-tauri run release --dry-run`；当前局部 dry-run 不能替代此门禁。真实发布、默认入口切换均尚未执行。

Task 12 保持 `in_progress`，直到核心真实旅程补验有证据。Task 13 不执行，Neutralino
无限期保留；当前没有已知未修复的本地内核测试失败，不将环境待验描述为通过。

### 首次本机启动反馈：Dock 有图标但无窗口（2026-09-24）

用户本机 dev 出现该问题，不归因于此前 agent 沙箱限制。启动入口原先在
`visible:false` 状态等待 requestAnimationFrame 再调用 window_ready；隐藏
WKWebView 可能暂停动画帧，形成显示依赖循环。现改为 React 17 同步 render 提交
DOM 后直接 await windowReady，并记录显示失败。typecheck 通过，重启后的本机显示
仍需确认；Windows 同样使用提交后显示，保留隐藏时决定标题栏模式的顺序。

上方 ZIP 是此次修复之前的构建；待启动确认后需重新构建并更新产物哈希，
不能把旧包的结构/签名通过当作此修复的窗口验证。

### macOS 任务封面不显示（2026-09-24）

用户确认同一任务在 Windows WebView2 正常、macOS WKWebView 显示破图。任务记录中的
实际地址 `i0.hdslb.com` 经系统 curl 返回 `200 image/jpeg`，无 Referer 时同样成功；
数据、域名归一化和 CDN 防盗链不是故障。为消除 WebView 网络栈差异，封面改由 Rust
共享 HTTPS 客户端读取，仅允许 hdslb.com/biliimg.com、JPEG/PNG/WebP、最大 4 MiB，
前端使用带短期引用缓存的 Blob URL；CSP 同步移除远程 img-src。cargo check、
typecheck、Vite build及 91 模块/40 IPC 对账通过。需完整重启 dev 后由用户确认
WKWebView 展示；此前 Mac ZIP 尚未包含本修复。

### macOS DEV 切片 IPC 契约修复（2026-09-24）

开发回归的 6 个切片任务（普通 AAC、Hi-Res FLAC、杜比 EC-3，各含视频/音频）
均在进入 FFmpeg 前失败；持久化错误为 `unknown field downloadBytes`。完整媒体与字幕
任务同期成功，确认不是下载器、FFmpeg 或编码兼容问题。原因是 sidx 规划对象还包含
仅供估算使用的 `downloadBytes`，TypeScript 结构类型允许该对象作为 `ClipInput`
传入，Tauri 运行时则被 Rust `deny_unknown_fields` 正确拒绝。现由
`platform/media.ts` 在 IPC 边界显式投影 `ffmpegStartSeconds` 与
`ffmpegDurationSeconds`，Rust 不放宽输入。typecheck 与 Vite build 通过；需在
当前 DEV 窗口重试视频、音频切片确认真实输出。
