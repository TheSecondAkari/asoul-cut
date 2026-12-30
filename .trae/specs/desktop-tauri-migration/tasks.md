# 桌面端迁移 Tauri 2 - 实施计划

> 实施方式：Task 0 窗口门禁已完成；Task 1–11 按依赖顺序实现同一个最终版本，HTTP/下载从一开始使用 Rust reqwest/tokio，仅 ffmpeg 保持 sidecar；Task 12 统一执行一次完整迁移验收；Task 13 为可选旧版清理（默认无限期保留，需用户未来明确批准）。任务拆分只用于控制代码依赖和风险，不代表发布中间版本。
> 开发主机：当前 Apple Silicon macOS 负责日常开发、macOS 实机与 universal 构建；Windows 11 x64 负责窗口专项和 Windows release 验收。
> 验证策略：每个任务只运行与改动直接相关的编译、纯逻辑或本地 smoke，不重复真实媒体链路；全部实现完成后统一按 [acceptance.md](./acceptance.md) 验收一次。遇到同一环境阻碍连续两次无进展，登记待验并继续，不在辅助测试上无限消耗。

## 贯穿 Task 1–11 的结构与维护性要求（2026-09-24 用户补充）

- 整理范围覆盖整个 `apps/desktop-tauri`，重点为 `platform`、`services` 和 Rust 后端。按真实职责划分目录，迁移时同步整理，不能只机械复制旧版平铺结构。
- `services` 按账号、B 站元数据、下载任务、媒体导出、设置、主题、更新等业务域组织；纯解析/匹配与 IO 编排明确分开。UI 只组装交互，不直接依赖 IPC。
- `platform` 对业务提供按能力划分的窄接口；Tauri SDK、IPC 参数/事件/错误适配集中在 `platform/tauri`。文件操作与媒体进程分开，拆掉笼统 `nativeTools`；不增加无实际作用的层层转发或通用执行入口。
- Rust 按窗口、路径授权与存储、凭据、HTTP 下载、媒体、任务取消等职责分模块；`lib.rs` 仅组装状态、注册命令和启动应用。跨模块共享错误、路径校验、取消和进度设施，避免各自重复实现。
- 复用以语义一致且至少有明确使用方为依据；优先项目内共享已验证纯逻辑，不抽取跨应用 UI 包，不引入通用仓储/插件框架等与本次需求无关的架构。
- 关键模块说明职责、调用方向与公开入口；复杂代码解释约束和原因（路径授权、请求门控、续传、取消、发布事务、平台差异），避免逐行复述代码的注释。
- 在现有 `AGENTS.md` 和迁移对照表维护目录导航、原生能力落点与检查命令；移动文件同步引用，移除被替代的兼容层和死代码。Task 11 验证分层、SDK 边界、循环依赖和文档路径。

## Task 0: Windows 标题栏方案与环境门禁

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 当前 Mac 仅作为开发机，不把 `.git` 元数据、提交身份或源码哈希基线作为实施前置；完整保留 `apps/desktop`，迁移代码只新增到 `apps/desktop-tauri`。
  - 当前 Mac 不重复安装 Rust；先加载 `~/.cargo/env` 并确认 Rust 1.98.1、Node 18.20.7、pnpm 8.15.9、Xcode Command Line Tools。补装 `x86_64-apple-darwin` target。Windows 侧确认 Rust、MSVC Build Tools 与 WebView2。
  - 用锁定的 Tauri/CLI 2.11.5 建最小 Windows PoC，只验证窗口，不复制业务代码。
  - 对比原生有边框窗口与 frameless 自绘标题栏。自绘方案必须通过原生 `WM_NCHITTEST/HTMAXBUTTON` 或经审计、锁版本的等价实现支持 Snap Layouts；不得只凭 `data-tauri-drag-region` 判定可行。自绘方案不通过时选用 Tauri 原生标题栏，迁移继续。
  - 在当前 Mac 验证最小应用 dev、`.app` 构建、资源解析和 ad-hoc 签名链路；明确 Windows/macOS 必须分别在原生主机构建。
- **Acceptance Criteria Addressed**: AC-0, AC-1
- **Test Requirements**:
  - `rule` TR-0.1: Windows 11 真机逐项验证 8 向缩放、拖顶/边/角贴靠、Win+方向键、Snap Layouts 悬停、最大化动画、圆角阴影、最大化态拖下、150% DPI 和双屏。
  - `rule` TR-0.2: 形成“自绘”或“原生”标题栏决策记录；自绘窗口硬性项有一项无法以可维护方案满足时，回退原生标题栏并进入 Task 1。
  - `rule` TR-0.3: Mac 上 `cargo/rustc` 通过显式环境加载可用，最小 `.app` 可运行；Windows PoC 可独立构建。
- **Evidence (2026-09-23)**:
  - 已新增 `apps/desktop-tauri` 最小 PoC，Tauri/Rust crate 与 CLI 均锁定 2.11.5，Rust toolchain 锁定 1.98.1；应用标识为 `com.asoulcut.desktop.tauri`。
  - Mac 上 typecheck、Vite build、`cargo check` 通过；dev 窗口进程成功启动。沙箱阻止 WebKit 写入 `~/Library/WebKit` 缓存并导致权限日志，不属于应用代码失败。
  - arm64 `.app` 构建成功，产物 11MB；ad-hoc 签名后 `codesign --verify --deep --strict` 通过，release 应用进程可启动。
  - `x86_64-apple-darwin` 与 `x86_64-pc-windows-msvc` target 已安装。Mac 交叉检查 Windows target 被缺少 `llvm-rc` 阻断；按原生主机构建约束留待 Windows 验证。
  - Windows 自绘标题栏 PoC 已实现集中式 `WM_NCHITTEST`，覆盖 8 向 resize、`HTCAPTION` 与 `HTMAXBUTTON`；原生标题栏对照可通过 `ASOUL_TAURI_NATIVE_FRAME=1` 启用。Windows 真机清单见 `apps/desktop-tauri/README.md`。
- **Windows 11 Gate Result (2026-09-24)**:
  - 用户已在 Windows 11 真机完成标题栏门禁操作，自绘方案通过；正式迁移采用 `custom` 自绘标题栏方案。
  - 已确认的门禁范围包括窗口缩放与贴靠、Win+方向键、Snap Layouts、标题栏拖动与双击、最大化态拖下、窗口按钮、DPI/多屏及系统窗口效果；操作说明与实现约束已维护到 `apps/desktop-tauri/README.md`。
  - `native` 原生标题栏与 `compat` 降级路径继续保留；Windows 10 专项兼容性作为发布前待验项，不阻塞 Task 1。

## Task 1: 工具链与 Tauri 工程骨架

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0
- **Description**:
  - 已建立 `apps/desktop-tauri` 并锁定 Tauri/CLI、`src-tauri/`、`Cargo.lock`、`rust-toolchain.toml`；继续把 PoC 配置收口为正式工程骨架，应用标识保持 `com.asoulcut.desktop.tauri`。
  - 配置窗口 1280×820、min 960×600、独立应用标识、CSP 放行现版实际使用的 B 站图片域与播放器 iframe。
  - 前端复用 React 17 + Vite 5 + 现有 pnpm/Node 18 基线；Mac 与 Windows 的 PoC dev 已启动，正式 UI 接入后只补一次启动 smoke。
  - 根 package.json 已增加 `dev:desktop-tauri`、`build:desktop-tauri`、`check:desktop-tauri`，不替换现有 `:desktop` 命令。
- **Acceptance Criteria Addressed**: AC-1
- **Test Requirements**:
  - `rule` TR-1.1: dev 命令在当前 Mac 与 Windows 真机均启动 Tauri 窗口；证据为命令输出与截图。
  - `rule` TR-1.2: `cargo --version`、锁定 toolchain、`@tauri-apps/cli --version` 可复现；Node 仍为 18.20.7。
  - `rule` TR-1.3: capabilities 文件中不出现本任务用不到的权限；CSP 与现版放行域一致。
- **Evidence (2026-09-24)**:
  - 已收口正式名称、0.2.0 版本（Tauri 配置读取 package.json）、窗口尺寸与 CSP；权限收窄为事件及标题栏按钮，禁止默认安装器目标。
  - Node 18.20.7、pnpm 8.15.9、Cargo 1.98.1 已确认；`cargo check` 通过；正式前端 typecheck/Vite build 通过。
  - PoC 双平台启动证据沿用 Task 0；正式 UI 的 GUI 启动与 IPC smoke 待原生能力接通后补验，不计作已通过。

## Task 2: 正式界面接入已验证的自绘标题栏

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Description**:
  - 将 Task 0 已通过的 Windows 自绘标题栏实现接入正式界面（40px、主题变量、三按钮），保持 Rust 与 CSS 几何常量一致；Snap Layouts 继续使用已验证的原生命中方案。
  - 窗口状态持久化（Tauri 自带状态或自建）、最小尺寸、高 DPI 正确。
  - 保持 PoC 已通过的最大化态拖下还原、按钮命中、模态拦截和 `custom`/`compat`/`native` 三模式，不重新探索 Task 0 已淘汰的实现。
- **Acceptance Criteria Addressed**: AC-2, AC-3
- **Test Requirements**:
  - `rule` TR-2.1: 正式界面接入后做一次窗口 smoke：拖动、最大化按钮 Snap Layouts、缩放、关闭和模态拦截无回归；完整窗口清单只在最终验收复核。
  - `rule` TR-2.2: 150% DPI 下窗口逻辑尺寸 1280×820、最小 960×600 正确。
  - `rule` TR-2.3: 新代码中不存在前端手写 resize 热区或伪最大化；Windows 原生命中实现集中在 Rust 平台模块。
- **Progress (2026-09-24)**:
  - 已接入正式 `TitleBar`、主题变量和 40/46 DIP 几何，SDK 窗口交互集中在平台实现；保留原有 Win32 subclass。
  - 现有嵌套模态弹窗统一锁定标题栏；锁定 window-state 2.4.1 持久化位置、尺寸、最大化与全屏，在帧类型确定后恢复，不恢复可见性/装饰以保持 ready-show 时序。
  - `cargo check`、前端 typecheck/Vite build 通过。正式窗口 smoke（包含 DPI、多屏、模态和退出）待平台能力接通后统一执行，不把编译视作实机通过。

## Task 3: 前端源码复制与平台层骨架

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 以 Task 0 记录的基线从 `apps/desktop/src` 复制前端源码；维护迁移对照表，迁移期间旧版必要修复必须登记并同步。
  - 建壳无关的 `src/platform/` facade 与 `src/platform/tauri/` 实现，机械改写当前 13 个 services、3 个 UI 文件及 `main.tsx` 的 Neutralino 路径引用；不创建并不存在于现版的 `windowFrame` 兼容层。
  - 平台边界规则：`@tauri-apps/api` 仅允许 platform/tauri 与 main 引导引用；TS 路径与 vite alias 配好。
  - 业务代码先编译通过（未实现命令可 stub），界面可渲染。
  - 按上方结构要求整理复制后的业务域与平台能力目录，维护旧文件 → 新职责对照，消除平铺的大杂烩模块；不保留仅为兼容旧路径而存在的转发文件。
- **Acceptance Criteria Addressed**: AC-1
- **Test Requirements**:
  - `rule` TR-3.1: 新工程 `tsc --noEmit` 与 `vite build` 通过。
  - `rule` TR-3.2: Tauri 窗口可渲染主界面框架（页面可切换，允许平台能力暂不可用）。
  - `rule` TR-3.3: 除平台层外无 `@tauri-apps/api` import（grep 证据）。
- **Progress (2026-09-24)**:
  - 已复制 UI/services 和明确使用的图标资源；未复制 Neutralino SDK、curl 或 PowerShell 实现。
  - 已将全部 `NL_*` 平台读取改为 Rust runtime 信息，业务调用接到语义化命令适配骨架；尚未实现的 Rust 命令不伪造成功。
  - `pnpm --filter asoul-cut-desktop-tauri run typecheck`、`build:web` 通过；SDK 引用扫描仅命中 `platform/tauri`。
  - 21 个平铺业务文件已按 auth/bilibili/tasks/export/settings/themes/updates 分域，纯媒体计算保留 media；53 个模块引用已更新，未保留旧路径转发文件。
  - nativeTools 已拆成 media 与 fileTransfer；Rust window/runtime 已从 lib.rs 拆出，移除未使用的 PoC get_window_mode 命令，补充关键职责注释。调整后 typecheck/cargo check 通过。
  - 原生 GUI smoke 待平台命令接通，不把结构完成视作实机通过。

## Task 4: Rust 进程执行器与 vendor 工具解析

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - Rust 内部实现只服务 ffmpeg/开发态 ffprobe 的受控进程管理器：argv 直传（不经 shell）、工作目录、stdout/stderr 有界流式输出、退出码；Windows Job Object/macOS 进程组保证取消时终止整棵进程树。
  - IPC 只暴露 ffmpeg、开发探测与取消等语义化命令；禁止向前端暴露任意 executable/command/cwd 的通用执行接口。
  - vendor ffmpeg 作为 Tauri resource 解析：dev 取现有 vendor，release 取资源目录；Windows 只认 vendor，mac dev 保留 Homebrew 回退。若使用 `externalBin`，必须验证 target-triple 命名和 universal 构建，不默认沿用当前目录结构。
- **Acceptance Criteria Addressed**: AC-5, AC-11
- **Test Requirements**:
  - `rule` TR-4.1: 从 TS 调起 vendor ffmpeg `-version` 成功并能收输出；参数含中文/空格路径无注入问题。
  - `rule` TR-4.2: 取消一个长耗时进程后进程树零残留（任务管理器/进程查询证据）。
  - `rule` TR-4.3: ffmpeg 缺失或 MANIFEST 校验失败时返回结构化错误，不回退到用户 PATH。
  - `rule` TR-4.4: 前端无法指定任意可执行文件；命令参数由 Rust 的结构化请求生成，相关 capabilities/command permissions 仅授予主窗口。
- **Evidence (2026-09-24)**:
  - 已实现 media/tools、plan、process：固定 vendor 路径、ffmpeg-manifest.json SHA256、有界 64 KiB 输出、argv 直传、stdin 关闭。macOS DEV 仅 vendor 缺失时回退固定 Homebrew 路径，哈希失败不回退。
  - Unix 进程组与 Windows 挂起创建 →Job Object 接管 → 恢复线程已实现；退出/取消等待进程与管道收束。共享 jobs 采用先预约再派发，解决取消先到竞态。
  - Rust 命令已配置 build.rs 自动权限与仅 main 本地窗口 capability。cargo check 通过；FFmpeg 实际调用与取消 smoke 留到 Task 8 本地样本，Windows 原生编译/运行待验。release 资源装配仍由 Task 10 完成。

## Task 5: 文件/目录/存储/对话框/外链能力

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Description**:
  - Rust 命令实现：文本/二进制读写、建目录、移动、递归删除（Windows 句柄占用短重试）、枚举排序（目录在前、zh-CN）、已知目录（temp/cache/downloads/appdata）、路径拼接/父目录、权限收紧（mac chmod，Win no-op）。
  - 文件访问限定到应用数据/cache、内部任务工作区与系统目录选择器授予的路径；评估 Tauri persisted-scope 或等价的路径授权记录，不接受前端传任意绝对路径即获得读写权限。
  - KV 存储（系统数据目录下 JSON 文件，键值语义对齐 readStoredData/writeStoredData）。
  - 目录选择对话框；打开外链/目录（https 与 BV 号白名单从 shell.ts 平移）。
  - TS 平台适配层；数据目录使用新应用标识，与旧版隔离。
- **Acceptance Criteria Addressed**: AC-4
- **Test Requirements**:
  - `rule` TR-5.1: 各能力在 Windows 真机经界面/调试验证通过（中文+空格路径覆盖）。
  - `rule` TR-5.2: 删除重试在文件占用模拟下行为与现版一致。
  - `rule` TR-5.3: 外链白名单拒绝非 https/非白名单主机（单测或证据）。
  - `rule` TR-5.4: 新工程运行时不读写 `%APPDATA%/com.asoulcut.desktop`（旧目录），证据为文件系统核查。
- **Evidence (2026-09-24)**:
  - files/paths、atomic、storage、shell 已接通语义命令。应用数据 files 与 private 分离，授权记录/KV 不通过文件 IPC 暴露；系统选择器授权持久化，真实祖先解析阻止 ../ 与链接越界。
  - 默认下载位置为 Downloads/A-SOUL Cut，仅授权应用子目录；用户选择其他目录后沿用其真实位置。Windows 便携 cache 与开发 .tmp 均限定在内部根目录，macOS 任务使用系统 cache。
  - 小文件 IPC 限制 16 MiB；KV/资源事务写入、跨平台不覆盖 rename、删除短重试、zh-CN 枚举、目录/HTTPS 白名单外链已实现。
  - cargo check、typecheck、Vite build 通过。目录对话框、双平台文件占用/路径实际行为及私有目录隔离核查仍待原生 smoke，不把编译视作通过。

## Task 6: 凭据存储 Rust 化

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Description**:
  - Windows Credential Manager 与 macOS Keychain 的 Rust 实现（keyring crate 或直接 Win32/Security API），新 target/service 名；read/write/delete、NUL/换行拒绝、长度上限、未找到语义。
  - 密钥不经命令行；TS 侧 credentialStore 签名不变。
- **Acceptance Criteria Addressed**: AC-4, AC-11
- **Test Requirements**:
  - `rule` TR-6.1: Windows 真机写入后可在凭据管理器查到新 target，读回一致，删除后读返回 null。
  - `rule` TR-6.2: 与旧 target `asoul-cut:bilibili` 互不可见（全新数据）。
  - `rule` TR-6.3: 当前 Mac 真机完成 Keychain 写入、读回、删除与重启恢复；Windows 实现在对应真机验收。
- **Evidence (2026-09-24)**:
  - 锁定 keyring 3.6.3，只启用 apple-native/windows-native；service 为 com.asoulcut.desktop.tauri:bilibili，Windows target 同名，macOS 使用默认用户 Keychain。不使用旧 asoul-cut:bilibili。
  - 写入/读取校验 NUL、换行和 UTF-16 2560 字节上限；未找到返回 null，删除未找到视为成功。系统操作在阻塞线程执行，错误不含凭据值。
  - cargo check 通过；Keychain/Credential Manager 实际写读删与跨重启恢复待原生窗口集中验证。

## Task 7: Rust HTTP 客户端与原生下载器

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3, Task 5
- **Description**:
  - 使用锁定版本的 reqwest + tokio 建立共享 HTTP 基础设施；采用平台原生 TLS/系统证书库，明确系统及环境代理策略、HTTPS 重定向、主机白名单、超时、响应体上限和结构化错误。
  - Rust 直接实现 B 站 API/版本清单小请求与媒体 Range 下载；不复制 `curl.ts` 的进程调用，不装配或回退任何 curl 可执行文件。
  - 下载器保留现版契约：Range 206/Content-Range/长度校验、自适应分块与最多 4 路并发、候选 CDN 回退、限速限长、Retry-After/412、合法前缀续传、进度节流和取消；GB 级数据直接落盘。
  - 元数据请求仍由 TS `metadataRequests` 统一串行门控，以上次真实请求结束为基准至少间隔 1000ms；Rust 不做绕过门控的隐式重试。
- **Acceptance Criteria Addressed**: AC-5, AC-6, AC-9, AC-11
- **Test Requirements**:
  - `rule` TR-7.1: 纯逻辑检查覆盖 URL/主机白名单、Range/Content-Range、长度上限、检查点和 Retry-After 解析。
  - `rule` TR-7.2: 使用受控小响应验证单路及多分块、暂停后续传和取消停止写盘；实现期不请求真实 B 站媒体。
  - `rule` TR-7.3: 小请求拒绝非 HTTPS、越权重定向和超限响应；元数据调度间隔保持至少 1000ms。
  - `rule` TR-7.4: 代码与运行时均不调用 curl；下载数据不经过 IPC/JS 内存。
- **Evidence (2026-09-24)**:
  - 锁定 reqwest 0.13.5（native-tls/system-proxy）与 tokio 1.53.1；Windows Schannel、macOS Security.framework，沿用 reqwest 系统/环境代理优先级，不维护独立 CA bundle。
  - http 按 policy / 请求编排 / stream 分层。HTTPS 域名与每跳重定向校验、范围/长度上限、30 秒读超时、总超时、300ms 进度、原生最多四路下载已接通。API 禁止自动重试和重定向；媒体有限重试识别 Retry-After，不重试 412。
  - TS 检查点保留分块布局、CDN 候选、续传编排；每个 Range 的网络读取/校验/写盘与并发上限均由 Rust 执行，文件数据不经 IPC。检查点改用 Rust 文件层的原子替换。
  - 登录与视频元数据改为内存小请求，Cookie/签名响应不落盘；登录请求也经共享 1000ms 门控。删除 curl 退出码依赖，改为结构化 NETWORK_ERROR/HTTP 状态。
  - cargo check、typecheck 通过；3 条本地 Rust 检查通过：主机/Range/Retry-After/敏感头规则、错误 Range 不覆盖前缀、暂停停止写盘与尾部续传字节一致。真实 TLS 企业代理、四路完整任务与双平台 IPC 留待 Task 12。

## Task 8: 媒体、文件与任务队列端到端接通

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 4, Task 5, Task 7
- **Description**:
  - 迁移 nativeTools 的磁盘空间、跨卷可取消复制、concat 拼接、tail 追加、ffmpeg 视频/音频命令链（clip、ec3 强制 mp4、flac、faststart）与开发态 ffprobe；彻底移除 Tauri 路径中的 PowerShell/windowsCommand 依赖。
  - 将 Rust 下载器接入 downloadCheckpoint、任务队列、taskRecovery、taskWorkspace（含 Windows 便携布局）、outputPreflight 与 exportClip，保持检查点和任务状态语义。
- **Acceptance Criteria Addressed**: AC-5, AC-6, AC-9, AC-11
- **Test Requirements**:
  - `rule` TR-8.1: 使用本地短媒体样本跑通下载结果 → ffmpeg → 发布，ffprobe 时长正确；实现期不重复真实网络下载。
  - `rule` TR-8.2: 暂停/急停后 Rust 下载任务停止、无 ffmpeg 进程残留；重启后检查点恢复成功。
  - `rule` TR-8.3: 磁盘空间读数、跨卷取消与 staging 清理正确；长路径/UNC/空间不足预检抽样与现版一致。
- **Progress (2026-09-24)**:
  - 文件流式复制/拼接/tail 追加已迁至 Rust；追加失败回滚原前缀，发布 staging 只新建不覆盖，数据缓冲固定 1 MiB。
  - 完整/切片视频、AAC/FLAC/EC-3 音频 argv 链已按旧实现顺序迁移；媒体工作区限 tasks/UUID，拒绝链接，ffprobe 仅开发可用。cargo check 通过。
  - Task 7 下载命令已接通检查点与导出；复制/拼接/追加及下载在取消/异常返回前等待后台写入结束，前端收到结束才可删除工作区。
  - macOS 本地 2 秒 AAC/MP4 → 生产 FLAC argv → 中文/空格目录发布 → ffprobe 时长与实时任务取消 smoke 通过。测试样本自行生成，不进入包；不启动 WebView、不请求 B 站。
  - 从 Windows 复制后 vendor 执行位丢失时，仅在新工程 .tmp 暂存已校验且带执行位的副本，保留旧版文件不动。
  - 以上为传输/媒体内核的分段验证；原生窗口 IPC、完整队列恢复、跨卷发布与 Windows 进程树仍需 Task 12 真机验证，不宣称完整用户链路通过。

## Task 9: 全业务链路联调（登录/批量/主题/更新检查/DEV 面板）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2, Task 6, Task 8
- **Description**:
  - 扫码登录+凭据持久化、单视频/多 P/合集批量、草稿与偏好、主题（8 预设+自定义图片）、版本更新检查（Gitee 清单 dry-run 与通知）、开发回归面板联调。
  - 平台判定改用 Tauri 提供的 OS/arch 信息；快捷键提示等 UI 平台分流保持。
- **Acceptance Criteria Addressed**: AC-4, AC-5, AC-8
- **Test Requirements**:
  - `rule` TR-9.1: 开发态完成登录恢复、建草稿、启动一项任务的集成 smoke；完整用户旅程留到 Task 12。
  - `rule` TR-9.2: DEV 回归面板固定用例可运行（DEV only，生产 DCE 零残留扫描通过）。
  - `rule` TR-9.3: 更新检查在 dry-run/真实清单下行为正确（红点/通知/以后再说）。
  - `rule` TR-9.4: 评审列出每个原生能力的 Windows/macOS 落点与待验清单。
- **Evidence (2026-09-24)**:
  - 所有业务已接到新平台命令。B 站模块拆为 types / normalize / API 编排 / clipBoundaries；JSON API 不再创建磁盘工作区，仅 sidx 预览保留短期文件。
  - 主题配置纯校验独立为 appearance，图片仍复制到新应用资源目录；更新清单纯校验独立为 manifest。
  - Tauri 改为独立 update-tauri.json 且校验 channel=tauri；修复 SHA256 被当 URL 丢弃、Windows 缺键误回退 Mac 包及地址/哈希各自回退不一致。
  - 视频域重构 typecheck 通过；完整工程边界、DEV DCE 与清单行为由 Task 11 统一检查。原生 GUI 已知受沙箱 WebKit 限制，登录恢复/批量/主题/DEV 真实界面链路统一留在 Task 12，不宣称联调真机通过。

## Task 10: Tauri 打包与发布链路

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 9
- **Description**:
  - Windows 原生主机构建 exe，并由自定义脚本产出免安装 zip：exe、资源、供用户手动运行的 WebView2 引导和 tools/ffmpeg；vendor MANIFEST SHA256 装配校验；curl/ffprobe/DEV 残留门禁；zip 中央目录自检；SHA256SUMS。
  - 当前 Mac 安装双 target 后构建 universal `.app`，装配 ffmpeg 资源，先签嵌套二进制再对 app 做 ad-hoc 签名，检查架构、权限位、quarantine 与解压启动。
  - 版本号单一来源；为 Neutralino/Tauri 并存期设计独立清单或明确客户端/channel 字段，避免旧客户端收到不兼容包；保留 Gitee release `--dry-run`。接入图标与任务栏/Dock 图标。
  - 文档：新工程 AGENTS.md、更新 migration-map/视觉方案/根 AGENTS.md。
- **Acceptance Criteria Addressed**: AC-7, AC-8
- **Test Requirements**:
  - `rule` TR-10.1: 干净机器语义下产出 zip，目录展开后可直接运行；内容清单与门禁逐项通过，Windows 包内无 curl 三件套。
  - `rule` TR-10.2: release --dry-run 全链路通过，update.json 键与地址正确。
  - `rule` TR-10.3: Windows 真机任务栏/窗口图标正确。
- **Evidence (2026-09-24)**:
  - 新增 tooling/scripts/tauri 的 package/archive/release：各原生主机构建、原始 vendor 哈希校验、Mac 先签 FFmpeg 并将实际哈希编入 Rust、外层 app 最后签名；Windows 装配固定 WebView2 引导，不包含 curl。
  - Mac universal app/zip 构建通过；arm64/x86_64、执行位、ZIP 中央目录/解压内容 SHA256、解压后 codesign --verify --deep --strict 均通过，随包 FFmpeg -version 成功。zip 为 19.55 MiB，位于 release/artifacts/darwin-universal。
  - 版本单一来源 package.json，图标同母图生成 RGBA PNG/ICO/ICNS。工具链锁移到应用根，当前 1.98.1 已补齐 Intel target，保证 check/build 使用同一工具链。
  - `release --dry-run --platform darwin-universal` 通过，独立 channel=tauri/update-tauri.json/tauri-v 标签；未读取令牌、未发布、未使用 Git。Windows 包及双包完整 dry-run 待 Windows 原生构建后补验。

## Task 11: 检查体系与根命令收口

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 9
- **Description**:
  - 新工程快速 check：typecheck + vite build + cargo check/clippy + 平台边界扫描（@tauri-apps/api 限定）+ DEV 残留 + docs 链接；失败非零。
  - Rust 单元测试聚焦纯解析、白名单、路径授权和检查点状态转换；不为外部工具、WebView 或完整媒体流程堆叠高维护成本模拟。
  - 根 package.json/AGENTS.md 命令表更新；插件与旧 desktop 检查保持绿色。
  - 完成全工程维护性收口：目录职责与源码一致、无空转发层和循环依赖、关键边界有注释、迁移对照完整，避免新旧实现静默分叉。
- **Acceptance Criteria Addressed**: AC-10, AC-11
- **Test Requirements**:
  - `rule` TR-11.1: 新 check 命令在故意制造违规时非零退出（至少注入 1 个边界违规验证）。
  - `rule` TR-11.2: `pnpm check:extension` 与旧 `check:desktop` 退出码 0；按迁移文件清单核查未修改插件业务源码，不依赖本机 Git 元数据。
- **Evidence (2026-09-24)**:
  - 已接入 typecheck/Vite、cargo check/clippy --all-targets -D warnings、AST 分层/运行时循环依赖、39 条 IPC 的声明/注册/权限/调用对账、生产 DEV 消除及文档检查。源码 89 个模块检查通过，故意注入越界 SDK 导入返回 1 后立即删除。
  - 4 条 Rust 本地内核检查全部通过。更新清单纯逻辑 smoke 覆盖 SHA256 保留、Windows 禁止 Mac 回退、下载/哈希同键及错误 channel 拒绝。
  - 修复 Windows canonicalize 前缀返回 UI 后误判 UNC；原生仍使用完整规范路径授权，系统打开目录使用显示路径。更新说明保持旧版任意 HTTPS 页面语义，BV/下载入口各自收窄校验。
  - 插件 build/check、旧桌面 check 通过；未改旧版或插件业务，图标仅运行 --tauri-only。全量 Tauri 检查末尾发现原文档指向未入库密钥文件的失效链接，改为本地路径说明后单独重跑 docs，通过 22 份维护文档（不重复已通过的编译/构建）。

## Task 12: 完整迁移双平台验收与一次性交付

- **Status**: `completed`（2026-10-07 用户确认收口）
- **Priority**: `high`
- **Depends On**: Task 10, Task 11
- **Description**:
  - 所有实现任务完成后，按 `acceptance.md` 只执行一次代表性真实用户链路：当前 Mac 完成匿名、登录媒体、暂停/继续/取消、主题与 release；Windows 完成窗口抽查、Rust 下载器、ffmpeg 与至少一条登录媒体链路。
  - 不单独验收 curl 过渡版本，也不重复执行下载器替换后的第二轮 AC-5/AC-6。DEV 回归面板 13 条完整矩阵只在正式发布前或发现系统性媒体差异时执行。
  - 未通过项区分为功能缺陷、环境阻塞、发布前待验；产出验收摘要供用户决定是否切换默认桌面实现。
- **Acceptance Criteria Addressed**: AC-1–AC-12
- **Test Requirements**:
  - `rule` TR-12.1: 核心用户旅程每项有证据（通过/失败/阻塞/待验四态），失败才阻塞；非核心压力项可登记到发布前待验清单。
  - `rubric` TR-12.2: 体积与资源表现；1-5；anchors 按 AC-12；阈值 >=4；实测数据证据。
- **Current result (2026-09-24)**:
  - Task 1–11 实现与当前主机必要检查已完成；Mac 发布包结构/签名/内核 smoke 通过，结果与手动补验步骤见 acceptance.md。
  - Mac 原生 UI/凭据弹窗/真实 B 站链路受已确认的 agent WebKit 沙箱限制，按两次受阻规则停止重复启动；Windows 当前无真机连接。核心 A–F 用户旅程与 Windows G 包仍待验，不能将本任务标为 completed 或切换默认入口。
  - 19.55 MiB 为当前 Mac ZIP 实测值；缺少同版本同机旧包、启动和下载期 CPU/RSS 对比，不评定 AC-12 通过。GB/限速/长断网/跨签名仍留发布前。
- **Current result (2026-10-07)**:
  - 用户已明确确认 Tauri 作为桌面端唯一实现继续演进，迁移结论以用户实际使用决策收口；本任务标 completed。
  - 发布前实机压测（GB/限速/断网/跨签名、干净机器信任、Windows release 全量）不属迁移验收阻塞项，继续登记在根 AGENTS、apps/desktop-tauri/AGENTS.md 与 docs/ARCHITECTURE.md 第 9 节。

## Task 13: 清理 Neutralino 旧版

- **Status**: `completed`（2026-10-07 执行）
- **Priority**: `low`
- **Depends On**: Task 12
- **Description**:
  - 完整迁移验收后可经用户批准把默认开发/下载入口切到 Tauri，但始终保留 Neutralino 回退实现。
  - 只有用户未来再次明确要求删除时，才移除 `apps/desktop`、其 tooling 脚本与 Neutralino 配置；用户也可以选择永久保留作为纪念或历史参考。
  - 未获得明确删除指令时，本任务永久保持 pending，不因 Tauri 发布而自动执行。
- **Acceptance Criteria Addressed**: AC-10
- **Test Requirements**:
  - `rule` TR-13.1: 删除后全仓 `pnpm check` 通过，无 neutralino 残留引用（grep 证据）。
  - `rule` TR-13.2: 任务执行前留存用户明确批准记录。
- **Notes**: “切换默认入口”和“物理删除旧版”完全分开；前者可在完整迁移验收后决定，后者没有默认时间表。
- **Result (2026-10-07，TR-13.2 批准依据：用户当日明确授权“确定后续就使用 tauri 了……旧版就只是冗余了，不需要”)**:
  - 已删除整个 `apps/desktop/`、7 个旧版专用 tooling 脚本（bundle/check/check-batch/finalize/prepare/publish-update/release-desktop）与根 `pnpm.overrides`；锁文件重新生成。
  - 根与 Tauri 工程的 dev/build/check 命令全部指向 `apps/desktop-tauri`；共用脚本（generate-icons、cdp-probe、check-docs）、回归技能、README/AGENTS/ARCHITECTURE 与 docs 方案文档完成 Tauri 化。
  - 双平台 CI 发版落地 `.github/workflows/release.yml`（tag `tauri-v*` 触发双原生构建+Gitee 发布，workflow_dispatch 仅预演），方案见 docs/桌面端版本更新检查方案.md 第 6 节。
  - TR-13.1：`pnpm check:docs` 0 错误；grep 残留仅限历史规格/方案文档中的事实性注记（已标注旧版移除）与 `check.cjs` 中防止 `@neutralinojs/` 依赖复活的主动门禁。`pnpm check:desktop` 结论以任务终验记录为准。
