# 桌面端迁移 Tauri 2 - 产品需求文档

## Overview

- **Summary**：将桌面端从 Neutralinojs 6.9（C++ 壳 + WebView2/WKWebView）迁移到 Tauri 2（Rust + 系统 WebView）。`apps/desktop-tauri` 在已通过的窗口 PoC 基础上直接实现最终架构：HTTP 请求与分块下载由 Rust（reqwest/tokio）承担，ffmpeg 保持受控 sidecar，不建设临时 curl 过渡版。
- **Purpose**：当前 Neutralino 正式应用主链路可用，但 Tauri 具有更广泛的使用与维护生态、更适合下载器和平台能力内化的 Rust 后端，并为未来可能开展的 Android 版本保留技术基础。Windows 自绘标题栏已通过真机 PoC；后续若框架升级造成无法修复的窗口回归，则回退原生标题栏而不放弃迁移。
- **Target Users**：A-SOUL Cut 桌面版 Windows 用户（主）与 macOS 用户；当前 Mac 可承担 macOS 实机验证，Windows 专属能力仍需 Windows 11 真机。浏览器插件用户不受影响。

## Goals

- Windows 11 真机 PoC 已验证自绘主题标题栏可保留要求的原生窗口行为；正式迁移采用已验证的 `custom` 方案，并保留原生标题栏回退。
- 目标窗口行为包括：8 方向缩放、拖顶/拖边 Aero Snap、Win+↑↓←→、Snap Layouts 悬停菜单、最大化动画、Win11 圆角与阴影。
- 前端 UI 与业务 services 行为对等迁移，用户可见功能不缩水（登录、解析、单视频/多 P/合集批量、主题、开发回归面板、版本更新检查等）。
- 平台层一次迁移到最终形态：文件、凭据和下载使用 Rust 原生能力，仅 ffmpeg 保持受控 sidecar；Tauri 包不装配、不调用 Windows vendor curl。
- 打包产出延续现有形态：免安装 zip + SHA256SUMS + Gitee 更新清单，发布链路平滑切换。
- 迁移期间现有 Neutralino 版保持可构建、可出修复包；切换经用户确认。

## Non-Goals

- 不做 iOS/Android 移动端（Tauri 具备能力，但 ffmpeg/后台下载/分发是独立工程，仅保留期权）。
- 不改动浏览器插件 `apps/extension` 任何代码与行为。
- 不做旧版用户数据迁移（明确全新数据开始：设置、凭据、任务记录、主题均不继承）。
- 不新增产品功能；迁移期冻结功能扩张，现有 DEV 回归面板保留但不升级为用户功能。
- 不做 Linux 适配；macOS 由当前 Apple Silicon 机器承担开发、构建和实机验证，Windows 专属能力在 Windows 11 真机验收。

## Background & Context

- 现状复核（2026-09-23，macOS）：Neutralino SDK 封装位于 `apps/desktop/src/platform/neutralino/` 6 个文件，另有 `platform/process/` 4 个文件与 `platform/download/curl.ts`；当前仍有 13 个 services、3 个 UI 文件及 `main.tsx` 直接引用 Neutralino 路径。迁移范围可控，但需要建立新的壳无关 facade，不能假设只替换少量 `windowFrame` 引用。
- 当前正式源码不存在 `TitleBar`、`windowFrame`、`ResizeEdges`、`setBorderless` 或伪最大化实现；双平台均使用系统有边框窗口。历史 borderless 白条、非客户区 inset 与最大化问题是迁移动机背景，不是当前分支正在运行的实现。
- 现有 Windows 平台能力大量依赖固定路径 PowerShell 5.1 + 内嵌 C# P/Invoke（凭据 CredMan、磁盘空间、流式复制拼接）与外部 curl/ffmpeg；Rust 侧可用 keyring、Win32 API/statvfs、tokio::process 等直接替代。
- 仓库约定（AGENTS.md）：「新应用只共享经过验证的纯逻辑，不强行共享 UI 或运行时」——新工程**复制**前端源码而非抽共享 UI 包。
- 应用当前 0.2.0 未公开发布，旧数据不继承的代价可接受（用户已确认）。
- 当前主开发机为 Apple Silicon macOS：Node 18.20.7、pnpm 8.15.9、Xcode Command Line Tools 与 Rust 1.98.1 已安装；Rust 位于 `~/.cargo/bin`，TRAE 进程当前未继承该 PATH，执行命令时需显式加载 `~/.cargo/env` 或修正 IDE 环境。`aarch64-apple-darwin`、`x86_64-apple-darwin` 与 `x86_64-pc-windows-msvc` target 已安装；Windows 产物仍坚持在 Windows 11 x64 原生主机构建与验收。

## Functional Requirements

### 工程与运行时

- **FR-1**：monorepo 新增 `apps/desktop-tauri`（Tauri 2.x 稳定版，版本锁定），含 `src-tauri/`（Rust）与前端源码（从 `apps/desktop/src` 复制并改造平台层）；React 17 + Vite 技术栈不变。
- **FR-2**：根目录命令新增桌面 Tauri 工作流（dev/build/check 命名与现有 `:desktop` 风格一致）；Node 18.20.7 + pnpm 8.15.9 基线不变；Rust 版本由 `rust-toolchain.toml` 固定，MSVC Build Tools 作为 Windows 开发前置写入文档。
- **FR-3**：新工程固定使用应用标识 `com.asoulcut.desktop.tauri` 及独立数据目录，与 Neutralino 版互不读写（全新数据）。

### 窗口与标题栏

- **FR-4**：Windows 正式界面沿用阶段零已通过真机验证的仓库内 `WM_NCHITTEST/HTMAXBUTTON` 自绘标题栏实现；不能退化为仅依赖 `decorations:false` 与 `data-tauri-drag-region`。继续保留 `compat` 与原生有边框标题栏回退。各模式都必须满足窗口默认 1280×820、最小 960×600、可缩放、居中、状态持久化，以及高 DPI（150% 起）和多显示器尺寸正确。
- **FR-5**：必须保留的原生行为（Windows 11 真机验证）：8 方向边缘缩放、拖到屏幕顶最大化、左右边半屏、四角四分屏、Win+↑/↓/←/→、最大化/还原动画、悬停最大化按钮 Snap Layouts 菜单、窗口圆角与阴影、Aero Shake（系统开启时）。
- **FR-6**：标题栏交互对等：拖动移动、双击切换最大化、最大化态拖下还原并跟随光标、三按钮（最小化/最大化切换/关闭）、模态遮罩打开时不可拖动；图标随状态切换。
- **FR-7**：macOS 不渲染自绘标题栏，使用系统红绿灯与原生窗口行为；窗口相关代码以平台条件隔离，并在当前 Mac 上完成开发态与 release 实机验证。

### 平台能力与下载架构

- **FR-8**：Rust 侧提供与现有平台层等价的能力面：文件/目录（读写文本与二进制、建目录、移动、递归删除含杀软句柄重试、枚举排序、已知目录、路径拼接）、KV 存储、选择目录对话框、打开外链/目录（保留现有 URL 与 BV 号白名单校验）、磁盘可用空间查询、跨卷可取消复制、分块拼接、tail 追加。前端不得获得无边界的任意文件系统能力；只允许应用数据/缓存目录、内部任务工作区和由系统选择器授予的用户目录。
- **FR-9**：凭据存储 Rust 化：Windows Credential Manager、macOS Keychain（新 target/service 名），读写删与长度/非法字符校验；密钥不进命令行参数。
- **FR-10**：ffmpeg 维持 vendor 定制二进制外部进程（Windows 随包、mac dev Homebrew 回退规则保留）；视频/音频（m4a/flac/ec3、完整/切片、clip 对齐）命令链与现有 nativeTools 完全等价；ffprobe 仅开发态、不进发布包。
- **FR-11**：Rust 内部进程管理器仅服务 ffmpeg 与开发态 ffprobe，以 argv 调用固定工具（不经 shell），支持 stdout/stderr 有界流式输出、退出码和取消；Windows 使用 Job Object 或等价机制终止进程树，macOS 使用进程组。IPC 只暴露媒体处理、探测与取消等语义化命令，不向前端暴露任意 executable/command/cwd 的通用执行接口。
- **FR-12**：直接用 reqwest + tokio 实现最终分块下载器，不迁移 curl 进程方案。使用平台原生 TLS/系统证书库并明确系统及环境代理策略，覆盖企业中间人证书场景；完整保留 HTTPS/域名白名单、Range 206 与 Content-Range 校验、4 路并发、限速限长、Retry-After/412、候选 CDN 回退、断点续传、进度事件和取消语义。
- **FR-13**：任务队列与恢复、便携工作区（Windows）、输出预检（UNC/长路径/盘符根/空间）、跨卷发布、批量下载、扫码登录、主题（含自定义图片资源）、版本更新检查（Gitee 清单）等业务链路在新壳上行为对等。
- **FR-14**：小型 HTTPS 请求（版本检查清单、B 站 API 请求）使用同一 Rust HTTP 基础设施，保持主机白名单、重定向限制、响应体上限、超时与静默失败策略；视频元数据请求仍统一经过 `metadataRequests` 的串行门控，以上次真实请求结束时间为基准至少间隔 1000ms，Rust 层不得增加不可见重试。
- **FR-15**：Tauri 工程不复制 Neutralino 的 `curl.ts` 进程实现，不装配 Windows vendor curl 三件套，也不提供 System32 curl 回退；旧版 `apps/desktop` 的 curl 代码与资源保持不动。
- **FR-16**：GB 级数据流始终直接落盘，不经过 IPC/JS 内存；跨 IPC 的只有控制消息与进度。

### 打包与发布

- **FR-17**：首版仅提供免安装 zip，不制作 NSIS/MSI/DMG。采用原生主机构建矩阵：Windows x64 在 Windows 构建，macOS universal 在 Mac 上安装双 target 后构建。Windows zip 内含 exe、供用户手动运行的 WebView2 引导和 vendor ffmpeg；macOS zip 内含 universal `.app` 与 vendor ffmpeg。两包均不得包含 curl、ffprobe、Node 或 DEV 残留；vendor ffmpeg 按 MANIFEST SHA256 校验装配；产物附 SHA256SUMS。若 ffmpeg 采用 Tauri `externalBin`，必须显式解决 target-triple 命名与 universal 构建装配。
- **FR-18**：版本号单一来源、`update.json` 清单与 Gitee 发布流程（含 `--dry-run`）继续可用，更新检查按平台键选择下载地址；切换期新旧版清单共存策略明确。
- **FR-19**：检查链路：前端 typecheck + 构建、Rust `cargo check/clippy`、平台边界检查（`@tauri-apps/api` 仅允许出现在 Tauri 平台层）、DEV 残留扫描、文档链接检查；检查失败必须非零退出。实施任务只做与改动直接相关的快速检查，下载与媒体真实链路在最终验收集中执行一次。

## Non-Functional Requirements

- **NFR-1（安全）**：外部进程一律 argv 调用、禁止 shell 拼接；不暴露通用进程执行 IPC；Rust 命令使用结构化类型、路径来源约束和文件名白名单；CSP 与 B 站域名放行策略对等；Tauri capabilities/自定义 command permissions 最小授权；凭据仅存系统凭据库。
- **NFR-2（体积/性能）**：以当前实际发布包和同机测量为基线，记录 Windows/macOS zip 体积、冷启动和下载期 CPU/RSS；Windows zip 硬上限沿用 60MB。实施期不因微小波动反复调优，只有明显回归（例如体积超预算、启动或资源占用恶化约 25% 以上）才阻塞切换；进度事件应节流到用户可感知但不淹没 IPC 的频率。
- **NFR-3（可维护性）**：平台抽象签名与现有 TS 接口尽量一致以降低 services 改动；Windows 专属逻辑集中隔离；不把历史伪最大化、前端 resize 热区或尺寸抖动等 workaround 带入新实现。
- **NFR-3a（结构与可读性，2026-09-24 用户补充）**：整个 Tauri 工程在迁移时按职责整理，重点拆分平铺的 services/platform。业务按领域组织，纯逻辑与 IO 编排分开，Rust 原生命令与实现模块边界明确；共享确有复用价值的类型、校验和基础设施，不制造层层转发与过度抽象。关键模块和复杂约束补充说明性注释，现有指南提供准确的目录导航、调用方向和验证入口，使人和 AI 都能定位与维护。该要求贯穿 Task 1–11，不改变现有产品行为或扩张功能。
- **NFR-4（双平台意识）**：所有 Rust 原生能力按 `#[cfg(windows)]/#[cfg(target_os="macos")]` 分支；macOS 在当前机器实测，Windows 专属能力在 Windows 11 真机实测，任何未运行项明确登记而不推定通过。
- **NFR-5（可回退）**：切换完成前 `apps/desktop` 保持独立可构建；迁移中的中间任务只要求可编译或可做局部 smoke，不作为临时版本发布。迁移期间冻结新功能，旧版必须修复同步登记到迁移对照表，避免复制源码后两套实现静默分叉。

## Constraints

- **Technical**：首个 PoC 以 Tauri/CLI 2.11.5 为候选并在通过后锁定；提交 `Cargo.lock` 与 `rust-toolchain.toml`，不依赖浮动 `stable`。Node 18.20.7/pnpm 8.15.9；React 17 不升级；Windows 10 1809+ x64 / macOS 14+；系统 WebView（WebView2/WKWebView）。
- **Business**：插件必须保持独立可用；不主动提交/发布，版本发布由用户安排；免费分发、不做代码签名的既有决策不变。
- **Repo 约定**：不强行共享 UI（复制源码）；`tooling/` 只放构建辅助；检查必须失败返回非零；新功能先维护方案。
- **Dependencies**：仓库根 `vendor/ffmpeg` 与 `vendor/webview2` 既有产物复用；Rust HTTP 使用锁定版本的 reqwest/tokio 与平台原生 TLS；Gitee 更新仓库与清单契约；图标母图 `assets/app-icon-source.png` 与 `pnpm icons:generate`。

## Assumptions

- `decorations:false` 本身不能保证 Windows 11 Snap Layouts。阶段零已在 Windows 11 真机验证仓库内 `WM_NCHITTEST/HTMAXBUTTON` 实现，正式迁移沿用该集中式 Win32 方案；原生有边框标题栏继续作为回退。
- Tauri 只交付一次最终迁移版本：完成 Rust 原生下载器、业务对等、打包和双平台代表链路验收后，再由用户决定是否切换默认入口；不发布临时 curl 版。
- 已核实 Tauri CLI 2.11.5 的 Node engine 可覆盖 Node 18.20.7；不提高仓库 Node 基线。
- 现有业务逻辑原则上不重写，但需要把散落在 services/UI 中的 Neutralino 路径引用迁移到新的壳无关 facade；以实际依赖扫描为准。

## Acceptance Criteria

### AC-0：Windows 标题栏方案门禁

- **Type**：`rule`
- **Given**：最小 Tauri PoC 在 Windows 11 真机运行
- **When**：验证自绘标题栏的拖动、缩放、贴靠、Win+方向键、Snap Layouts、最大化拖下、高 DPI 与多屏
- **Then**：全部硬性窗口能力通过则采用自绘标题栏；任一关键能力无法以可维护方案实现则采用原生有边框标题栏，之后继续迁移
- **Pass Condition**：形成明确的“自绘”或“原生”方案结论、实现依赖与录屏证据
- **Evidence**：PoC 源码、锁定依赖、Windows 真机记录

### AC-1：新工程可开发运行

- **Type**：`rule`
- **Given**：当前 macOS 开发机已加载 Cargo 环境，Windows x64 机器装好 Rust 与 MSVC Build Tools
- **When**：分别执行新工程的 dev 命令
- **Then**：Tauri 窗口启动并加载现有 React 界面（下载任务/设置/主题等页面可达）
- **Pass Condition**：macOS 与 Windows 的 Tauri dev 均启动成功；Windows 窗口尺寸 1280×820（高 DPI 下逻辑尺寸正确），DevTools 可打开
- **Evidence**：启动截图 + 命令输出记录

### AC-2：原生窗口行为完整保留

- **Type**：`rule`
- **Given**：Windows 11 真机运行新工程
- **When**：分别执行边缘拖拽、拖顶/拖边/拖角、Win+方向键、悬停最大化按钮、双击标题栏、最大化态拖下
- **Then**：全部对应原生窗口行为生效，窗口圆角与阴影存在
- **Pass Condition**：8 向缩放、Aero Snap（顶/边/角）、Win+↑↓←→、Snap Layouts 菜单、最大化动画、圆角阴影逐项真机通过并有证据；无白条/死区
- **Evidence**：逐项操作录屏或分步截图 + Win32 几何测量（如需要）

### AC-3：标题栏交互对等

- **Type**：`rule`
- **Given**：Windows 真机
- **When**：拖动、双击、最大化态拖下、点击三个按钮、打开模态后拖动
- **Then**：行为与阶段零确认的标题栏方案一致，模态期间不可拖动
- **Pass Condition**：FR-6 各子项逐条验证通过
- **Evidence**：真机操作记录

### AC-4：平台能力面对等（文件/存储/对话框/外链/凭据）

- **Type**：`rule`
- **Given**：新工程
- **When**：在界面中触发目录选择、读写设置与主题、保存/读取登录凭据、打开外链与目录、自定义主题图片导入
- **Then**：全部成功；凭据写入系统凭据库（可在凭据管理器/Keychain 查到新 target），删除后失效
- **Pass Condition**：各能力真机验证通过；旧版数据目录不被读写（全新数据隔离）
- **Evidence**：操作记录 + 凭据管理器截图 + 文件系统核查

### AC-5：媒体主链路对等

- **Type**：`rule`
- **Given**：当前 Mac 与 Windows 真机均可访问真实 B 站
- **When**：Mac 先完成匿名和登录态代表任务，Windows 再完成至少一条登录媒体任务；覆盖 H.264+AAC 以及 FLAC 或 EC-3、完整或切片、中文+空格输出目录
- **Then**：产物可播放，ffprobe 开发态时长校验通过（沿用 DEV 回归或等价核验）
- **Pass Condition**：两平台代表任务成功；下载数据由 Rust 直接落盘；ffmpeg 来自受信任路径且取消后无进程残留。完整编码组合矩阵延后到发布前验收
- **Evidence**：任务记录 + 产物 ffprobe 输出 + 进程核查

### AC-6：队列、取消与恢复对等

- **Type**：`rule`
- **Given**：一个进行中的多分块任务
- **When**：暂停、急停、断网、杀进程后重启恢复
- **Then**：行为与现版一致——取消后 Rust 下载任务停止且零 ffmpeg 进程树残留，未完成任务可从检查点恢复
- **Pass Condition**：4 路并发下载、暂停/取消后网络读取与文件写入停止、ffmpeg 进程零残留、重启恢复各验证通过
- **Evidence**：操作记录 + Windows 任务管理器或 macOS 进程查询快照

### AC-7：打包与校验门禁

- **Type**：`rule`
- **Given**：新工程构建
- **When**：执行生产构建与打包脚本
- **Then**：产出 Windows zip + SHA256SUMS；vendor ffmpeg 经 MANIFEST 校验；包内无 curl、ffprobe 和 DEV 残留；更新检查发布 dry-run 通过
- **Pass Condition**：干净构建产物结构、压缩包内容清单与哈希校验全部通过；`--dry-run` 发布检查通过
- **Evidence**：构建日志 + zip 清单回读 + dry-run 输出

### AC-8：macOS 实机完整性

- **Type**：`rule`
- **Given**：完成最终迁移实现并在当前 Apple Silicon Mac 构建 universal `.app`
- **When**：执行启动、目录、凭据、主题资源、Rust 下载器、ffmpeg、取消和一条完整媒体任务
- **Then**：macOS 原生红绿灯与核心用户链路可用，无 Windows 行为硬编码；Intel slice 至少通过构建与产物结构检查
- **Pass Condition**：Apple Silicon 实机核心链路通过；无法直接运行的 Intel slice 与无签名下载场景单独登记
- **Evidence**：操作记录、ffprobe 结果、universal 架构检查、应用包与签名/隔离属性检查

### AC-9：Rust 原生下载器

- **Type**：`rule`
- **Given**：Tauri 版首次完整实现使用 reqwest/tokio 下载器
- **When**：在同一次 AC-5/AC-6 代表性链路中覆盖下载、并发、续传、取消和异常场景，并审计包内容
- **Then**：行为与现版契约对等；数据直接落盘；Windows zip 内无 curl 三件套，运行时不拉起 curl 子进程
- **Pass Condition**：代表性媒体任务通过、取消无残留、包内无 curl、运行进程中无 curl.exe
- **Evidence**：任务证据 + zip 清单 + 进程核查

### AC-10：插件与旧版零伤害

- **Type**：`rule`
- **Given**：迁移全程
- **When**：运行插件检查与旧桌面检查
- **Then**：`apps/extension` 零业务改动且检查通过；切换前 `apps/desktop` 检查始终通过
- **Pass Condition**：迁移不修改 `apps/extension` 业务源码；两条检查命令退出码 0
- **Evidence**：迁移文件范围核查 + 检查输出

### AC-11：平台层安全与质量

- **Type**：`rubric`
- **Dimension**：Rust/TS 平台层的安全性与可维护性（无 shell 注入面、能力最小授权、错误处理结构化、与现有抽象签名一致性）
- **Scale**：1-5
- **Anchors**：1 = 仍存在 shell 字符串拼接或越权命令；3 = 主要路径 argv 化但校验/错误处理零散；5 = 全 argv、入参校验完整、capabilities 最小、错误类型可判别、模块边界清晰
- **Pass Threshold**：>= 4
- **Evidence**：代码评审 + clippy 输出 + 安全自查清单

### AC-12：体积与资源表现

- **Type**：`rubric`
- **Dimension**：zip 体积、冷启动、下载期内存/CPU 相对现状
- **Scale**：1-5
- **Anchors**：1 = Windows zip 超过 60MB 或出现明显卡顿；3 = 未超硬上限但缺少同机对比；5 = 有同机基线且体积、启动和任务期资源无约 25% 以上回归
- **Pass Threshold**：>= 4
- **Evidence**：包大小对比、启动计时、任务期任务管理器采样

## Confirmed Decisions

- 2026-09-24 Windows 11 真机门禁通过，正式迁移采用已验证的 `custom` 自绘标题栏；保留 `native` 与 `compat` 回退路径。
- Tauri 版直接实现 Rust 原生 HTTP/下载能力，不实现、打包或验收临时 curl 过渡版；全部迁移内容完成后统一验收一次。
- 完整迁移验收后可以切换默认入口；Neutralino 旧版无限期保留，只有用户未来再次明确批准时才删除。
- 首版仅发布免安装 zip，不制作安装器。
- Tauri 应用标识固定为 `com.asoulcut.desktop.tauri`，不继承 Neutralino 用户数据。
- Windows Snap Layout 原生命中采用已通过真机验证的仓库内 Win32 实现，不引入第三方标题栏插件。
- 当前 Mac 仅用于开发，不要求配置个人 Git 身份或恢复 `.git` 元数据，也不生成迁移前源码哈希基线；现有 `apps/desktop` 始终保留。
