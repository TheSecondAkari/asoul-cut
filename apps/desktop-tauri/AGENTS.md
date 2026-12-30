# AGENTS.md - Tauri 桌面应用

## 当前范围

`apps/desktop-tauri` 是桌面端唯一实现（Tauri 2）。Task 0 已于 2026-09-24
通过 Windows 11 真机门禁，正式迁移采用 `custom` 自绘标题栏；正式 UI 与
Rust 文件、凭据、下载、媒体命令已接通。早期 Neutralino 实现（原
`apps/desktop`）已于 2026-10-07 经用户批准移除，迁移任务记录保留在
`.trae/specs/desktop-tauri-migration/` 供历史追溯。

## 技术基线

- Tauri / CLI 2.11.5，Rust 1.98.1。
- Cargo 最低 Rust 版本 1.89（OS 文件锁 API），检查与构建仍使用锁定的 1.98.1。
- React 17 + TypeScript 5.7 + Vite 5。
- Node 18.20.7 + pnpm 8.15.9。
- 应用标识固定为 `com.asoulcut.desktop.tauri`。

## 命令

```bash
pnpm dev:desktop      # 仓库根：tauri dev（应用目录内为 pnpm dev）
pnpm check:desktop    # 仓库根：完整检查（应用目录内为 pnpm check）
pnpm build:desktop    # 仓库根：当前原生主机绿色包
pnpm --filter asoul-cut-desktop run release --dry-run
```

`build` / `build:app` 均为当前原生主机绿色包构建；macOS 输出 universal app+zip，
Windows x64 输出 exe+zip，不制作安装器。工具链锁放在本应用根，使 check 与
Tauri CLI 使用同一个 Rust 版本。Mac 首次需
`rustup target add --toolchain 1.98.1 x86_64-apple-darwin`。

若 IDE 未继承 Rust 环境，执行命令前使用：

```bash
export PATH="$HOME/.cargo/bin:$PATH"
```

`Cargo.toml` 固定 release 体积 profile（`lto="thin"`、`codegen-units=1`、
`panic="abort"`、`strip=true`、`opt-level="s"`，Tauri 官方 App Size 推荐）。
2026-10-11 Windows 冷构建实测：默认 16.22MB/73s → thin+abort 8.96MB/76s；
fat LTO 仅再小 0.39MB 但 117s（Mac CI ×10 计费，不采用）；回退 unwind 会
涨到 12.48MB/118s，且 Tauri 2.11.5 不 catch_unwind、命令 panic 只会让前端
Promise 挂起，故保持 abort（业务错误一律走 Result 链，panic 视为 bug）。
对比 release 体积或验证产物必须走 tauri build / `pnpm build:desktop`：
裸 `cargo build --release` 不嵌前端 dist（产物约小 4MB、启动白屏），
其体积数字无参考价值。

## 边界

- macOS 始终使用原生标题栏（`frame = native`）。
- 主题背景范围：Mac 仅提供内容区、内容区与侧栏；未接通窗口透出，不显示跟随桌面或覆盖顶栏的范围。旧配置/导入的 `window` 回退为 `workspace`、`desktop` 回退为 `content`；Windows 四档范围与 Acrylic 链路不变。
- Windows 启动时三选一（见下节），决策只在 `src-tauri/src/window.rs::decide_frame`，
  非客户区逻辑只能放在 `src-tauri/src/windows_frame.rs`，不得在前端添加 resize
  热区或伪最大化。
- 正式 UI/services 已接到 Rust 原生命令；不复制 Neutralino SDK、curl/PowerShell 实现，不得伪造平台调用成功。
- Tauri 正式版直接使用 Rust reqwest/tokio 处理 HTTPS 请求与分块下载，数据直接落盘；不迁移 Neutralino 的 curl 进程方案，不装配或回退 Windows curl。
- ffmpeg 继续使用仓库固定 vendor 二进制和 Rust 受控进程管理器；不得向前端暴露通用命令执行接口。
- 独立弹幕：草稿支持完整/切片弹幕（`outputKind=danmaku`），CLI 支持 `--kind danmaku`；只依赖分 P 元数据，不选媒体/字幕轨道、不请求播放地址、不运行 FFmpeg。复用 `core/export/danmaku.rs` 成对发布 XML + ASS；空弹幕为任务失败，取消/失败回滚本次半对。结果 `outputPath` 指向 XML，另记录 XML/ASS 双路径；独立任务不能叠加附带项，视频/音频附带弹幕仍保留。
- 视频任务允许“不要音频”（纯画面）：`Selection.audio = None` 是唯一表达，媒体计划据此走无音频分支（完整导出只读 video.m4s，切片跳过合并直接产出 `output.mp4`）；任务卡片用 `Recipe.noAudio`（true 才序列化）冻结该选择，恢复时不重新挑音轨。纯音频任务仍必须有音轨；CLI 用 `--no-audio`（配方 `noAudio`），只接受 `-k video`。
- 主窗口不嵌入第三方页面或 iframe（CSP `frame-src 'none'`）：待下载卡片的原视频预览改为系统默认浏览器打开 B 站官方页面，切片草稿带 `t` 参数从片段起点开播。
- Windows 专属结论只能由 Windows 11 真机验证得出；macOS 构建通过不能替代。

## 结构与维护约定

- 全工程按职责组织。业务按账号、元数据、任务、导出、主题、设置、更新分域；纯解析/匹配与 IO 编排分开，准确进度见 [任务文档](../../.trae/specs/desktop-tauri-migration/tasks.md)。
- `ui` 负责交互与展示，`services` 负责业务，`platform` 提供窄能力契约，`platform/tauri` 隔离 SDK、IPC 生命周期与错误。Rust 分模块处理授权、存储、HTTP、媒体、凭据和窗口，入口只做组装。
- 共享内核迁移进行中：`src-tauri/core`（`asoul-cut-core`）不依赖 Tauri；认证/解析/门控、可续传下载、SRT/XML/ASS、导出、计划/关键帧预览、批量选轨、配方恢复与 GUI 建卡/历史/队列规则已迁入。GUI 的 `src-tauri/src/{bilibili,export,tasks}.rs` 是窄 IPC，前端对应 service 只适配结果/进度。原生 CLI 生命周期和入口尚未切换。唯一进度入口见[迁移进度](../../docs/桌面端内核下沉与CLI迁移进度.md)。
- 不建设通用执行器 IPC、万能 `utils`、无消费者的抽象；与插件只共享经过验证的纯逻辑，不共享 UI 或运行时。
- 给关键模块标注职责、依赖方向、公开入口；注释解释取消、续传、路径授权、发布原子性与平台差异的原因，避免逐行复述。
- 改目录同时更新导入、检查规则和文档；不依赖 Git 身份或 diff。迁移期历史保留在 `.trae/specs/desktop-tauri-migration/`，不另建聊天摘要。

### 目录导航

| 目录 / 入口                                   | 职责                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `services/auth`                               | 扫码、内存会话与凭据恢复                                                             |
| `services/bilibili`                           | 内核结果类型、展示链接/身份、解析与索引预览适配；不处理外部 API 响应                 |
| `services/tasks`                              | 草稿编辑、原生选轨/配方/历史适配与工作区设置                                         |
| `services/export`                             | 原生计划与导出适配、展示命名；预检/检查点只在内核                                    |
| `services/media`                              | sidx 协议展示类型；没有媒体算法                                                      |
| `services/settings`、`themes`、`updates`      | 各域 IO；appearance / manifest 分别负责纯主题配置、更新清单校验                      |
| `platform/images.ts`、`download.ts`           | 小型远程封面与更新清单；媒体/凭据原始 IPC 已删除                                     |
| `platform/tauri`                              | SDK、IPC 错误及取消/进度生命周期                                                     |
| `src-tauri/src/lib.rs`                        | 原生状态、插件及命令组装                                                             |
| `src-tauri/core/src`                          | 无 Tauri 的共享业务内核；Cargo workspace 与 GUI 共用锁文件                           |
| `src-tauri/src/window.rs`、`windows_frame.rs` | 窗口状态/模式与 Win32 命中                                                           |
| `src-tauri/src/files`                         | paths 授权、atomic 事务写/不覆盖移动、transfer 大文件流式任务                        |
| `src-tauri/src/storage.rs`、`credentials.rs`  | 私有 KV、系统凭据库（独立 service/target）                                           |
| `src-tauri/src/jobs.rs`、`error.rs`           | 原生任务预约/取消/结束与结构化错误                                                   |
| `src-tauri/src/diagnostics.rs`                | GUI 诊断适配：IPC 上报、panic hook 与另存为；读写实现见 core diagnostics           |
| `src-tauri/src/media`                         | plan 纯 argv、tools 固定工具校验、process 受控执行与进程树                           |
| `src-tauri/src/http`                          | policy 纯校验、mod 请求/重试、stream 直落盘与进度；最多四路下载                      |
| `tooling/scripts/tauri`（仓库根）             | package 装配签名、archive ZIP/内容校验、release 独立清单发布、check AST/ACL/DEV 门禁 |

文件访问只允许应用数据/缓存、开发 `.tmp`、Windows 便携 cache 与系统选择器
授予的目录。默认输出为 Downloads 下的 `A-SOUL Cut` 子目录；不隐式授权整个
Downloads。`app_data/files` 用于主题等资源，`app_data/private` 保存 KV、目录授权与
`logs/desktop.log` 诊断日志，文件 IPC 不得访问 private 或删除其祖先。小文件 IPC 限 16 MiB，
大文件走 transfer/下载器。诊断日志由 Rust 追加写（1 MiB × 3 份轮转、120 行/分钟限流），
前端只经 `append_diagnostics` 上报任务失败与未捕获异常，设置页“帮助与诊断”经
`export_diagnostics` 另存为单个 txt，CLI `diagnostics export` 导出同一份报告；日志不含
Cookie、Authorization 或签名 URL。失败行带发生时的阶段；裸 IO 与 FFmpeg 启动失败会补
具体路径（启动失败含可执行文件与参数前缀），不只复述界面文案。

Windows 授权与 IO 始终比较 canonical 路径；返回目录给界面时由 files/paths::display
移除本地盘符的 verbatim 前缀，UNC 保留网络表示，避免误拒普通盘符目录。

FFmpeg 原始 vendor 位于仓库根 `vendor/ffmpeg`，新工程
`ffmpeg-manifest.json` 登记迁移实测哈希，不伪造上游来源。release 解析
resource_dir/tools/ffmpeg；不接受前端工具路径。Windows 挂起创建
后先挂 Job Object 再恢复线程，Unix 使用进程组。禁止把进程 argv 构造移回 TS。
macOS DEV 的 vendor 执行位丢失时，校验后复制到本工程 `.tmp/native-tools` 并赋予
执行权限；release 必须由打包链赋予正确执行位。

打包先按原始 manifest 校验，再复制到本工程 `.tmp/package`；macOS 在该处对
FFmpeg ad-hoc 签名，实际 SHA256 通过 `ASOUL_FFMPEG_SHA256` 编入 Rust，之后只签
外层 app，不修改 FFmpeg。`build.rs` 拒绝缺少该哈希的裸 release 构建。
输出为 `release/artifacts/win-x64` 或 `darwin-universal`，含可直接运行的目录、
zip、SHA256SUMS.txt、build-info.json。ZIP 中央目录、Unix mode 与解压内容 SHA256
均回读核验；Mac 额外解压并将 `.app` 单独移离原目录，验证签名、包内 CLI
及符号链接版本调用、内嵌 skill ZIP 导出与 FFmpeg 哈希。Windows 同样校验 CLI
skill 导出，分发包不含外置模板目录；Windows zip 上限 60 MiB。

更新说明母本为应用根目录 `release_notes.json`，随代码维护；`release/` 整个目录
由 gitignore 排除，用于本地发包产物。
版本唯一手工来源为 package.json（发版只改这里和 release_notes.json）；Cargo.toml
`[package]` 与 Cargo.lock 的版本不手改：`tooling/scripts/tauri/sync-version.cjs`
负责以 package.json 为准同步（只改本 crate 版本，不碰依赖版本），package 出包前
自动同步，tag-release 在 dry-run 只读校验、正式发版同步后还要求 package.json、
release_notes.json 与两个 Cargo 文件共四个版本文件均已提交（否则拒绝打 tag，
防止 tag 指向旧版本提交），check 门禁断言三者一致。手动同步：
`pnpm --filter asoul-cut-desktop run sync-version`。release_notes.json 只维护说明。两原生主机各自构建，
发布前把两份平台目录汇集在同一 artifacts 根。`release --dry-run` 离线校验双包；
`--dry-run --platform darwin-universal` 仅校验当前平台，不能视为双平台门禁通过。
真实发布使用环境变量 ASOUL_GITEE_TOKEN，经 Gitee API 上传双包后最后写
`update-tauri.json`（channel=tauri，tag=tauri-v 版本，清单经 Gitee Contents API 提交）。
双平台 CI 自动构建与一键发版方案见 [版本更新检查方案](../../docs/桌面端版本更新检查方案.md)。
workflow 为 `.github/workflows/release.yml`：推 `tauri-v<version>` tag 即在
windows-latest 与 macos-latest 并行构建，先发布主仓库 GitHub Release（双 zip +
`SHA256SUMS.txt`，使用内置 `GITHUB_TOKEN`），再发布到 Gitee 并更新清单；
手动 workflow_dispatch 只构建预演；首次使用前需在 GitHub 仓库 Settings → Secrets
配置 `ASOUL_GITEE_TOKEN`。Gitee 发布步骤允许失败（`continue-on-error`），失败时
`update-tauri.json` 不更新，需按发布文档 6.6 用 `pnpm release:desktop:local --replace`
本地兜底补发。插件由 `.github/workflows/release-extension.yml`
（tag `extension-v<version>`）单独构建并仅发布到 GitHub Release，不上 Gitee。
本机一条命令完成打 tag 并推送：`node tooling/scripts/tauri/tag-release.cjs`
（版本取 package.json，会先校验 tag 与远端状态）。
CI 发布失败兜底：从失败的 Actions 运行页下载 `tauri-win-x64` 与
`tauri-darwin-universal` artifact，放到仓库根，仓库根运行
`pnpm release:desktop:local`（默认读这两个 zip，可用 `--win/--mac` 指定路径）：
本机解压、复核 build-info/SHA256 与双平台离线门禁后，再走同一条 release 链路。
令牌优先取环境变量，缺失时回退读取仓库根 `.env` 的 `ASOUL_GITEE_TOKEN=…`；
默认沿用 release.cjs 的残缺 Release 门禁，加 `--replace` 才删除当前版本 tag 下的
已有 Release（含残留附件，tag 保留）后全新发布。
仅用于海外 runner 上传 Gitee 超时等 publish 失败，不替代 tag 流水线的构建门禁。
不要在未经用户安排时执行真实发布。图标从根母图派生：仓库根运行
`node tooling/scripts/generate-icons.cjs` 同时刷新插件与桌面图标。
可用根目录 `pnpm icons:generate --rounded` / `--no-rounded` 统一开关圆角；
无参数时取脚本 `defaultRounded`（默认关闭）。PNG、ICO 与 ICNS 一起处理，
不按操作系统分开设置，不改写母图；生成后重新构建才会进入应用包。

`check` 包含 typecheck/Vite、cargo check/clippy（warnings 为错误）、AST 分层/运行时
循环依赖、语义 IPC 的注册/授权/调用对账、生产 DEV 消除、故意越界失败验证及
文档链接。命令数量随新增能力变化，以扫描输出为准。临时越界文件检查后立即删除。

HTTP 固定 reqwest 0.13.5 的 native-tls/system-proxy：macOS Security.framework、
Windows Schannel 读取系统证书；系统代理与 HTTP(S)\_PROXY/ALL_PROXY/NO_PROXY 按
reqwest 优先级生效。TLS 校验不关闭。API 每次调用只请求一次，不自动跟随重定向；
元数据和扫码共享 1000ms 门控。小响应（API 16 MiB / 更新 256 KiB）只存内存；
Cookie 不写普通文件、不发媒体 CDN。媒体 Range 可有限重试，续传响应头只落盘
Content-Range/Content-Length 等证据，不保存 Set-Cookie/签名 Location。
任务封面不由 WebView 直接跨域加载：Rust 只允许 hdslb.com/biliimg.com，
限制 JPEG/PNG/WebP 与 4 MiB，前端转 Blob URL 并短期复用。这样统一
WKWebView/WebView2 行为，CSP 的 img-src 无需开放远程域名。
分块布局、候选 CDN、检查点、导出、认证/元数据门控与队列规则属于共享 Rust 内核。
视频归一化在 `core/src/bilibili/normalize.rs` 检查 view 的 `redirect_url`：
明确跳到 B 站 `/bangumi/play/` 的官方 PGC 节目返回
`UNSUPPORTED_COPYRIGHT_VIDEO`，界面提示「这是B站官方的版权视频，不支持解析。」，
不再请求播放轨道；GUI 与原生 CLI 共用该边界。不要用 `copyright=2`、
`rights.download=0` 或 UP 主名称判断，以免误拦普通转载/UGC。
取消必须等待所有文件写入与进程结束再返回。固定 `<id>.export.guard` 位于任务命名空间根，
执行与 GUI 清理持有同一 OS 锁；guard 不删除，避免 inode 竞态。

本地验证：`cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml --workspace --lib`
（仓库根）。固定迁移前 TS golden、受控 HTTP 响应与自制两秒 AAC 样本验证内核，不代替双平台 IPC/真实 B 站验收。
独立内核调用：`cargo run --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml -p asoul-cut-core --example kernel-plan`，不启动 Tauri/JS/WebView。

CLI 分支快速验证（Windows / macOS）：仓库根运行 `pnpm verify:cli`，入口为
`tooling/scripts/cli-verify/cli-verify.cjs`，按平台分发到同目录的 `cli-verify.ps1`（Windows）
或 `cli-verify.sh` + `cli-verify-macos.cjs`（macOS）；其他辅助入口见[脚本导航](../../tooling/scripts/README.md)。
在线阶段要求已接受声明、已登录且退出 GUI/其他 CLI，启动前把 `cli-tasks` 整体改名隔离、结束恢复；
默认跑协议/参数、导出/删除与批次取消三组，Windows `-Phase contract|media|cancel`、
macOS `--phase contract|media|cancel` 可分开执行；Mac 另支持不读账号/数据且不联网的 `--phase offline`。
两平台可用 `pnpm verify:cli --phase skill --cli <待测CLI>` 单独验证内嵌 Skill ZIP；
不需登录、声明、GUI 退出或 FFmpeg，不接触应用任务目录。共用
`cli-verify-skill.cjs` 同时接入 `all/contract` 与 Mac `offline`，核对参数拒绝、
人读/JSON、移动副本空 PATH 导出、版本/路径/相对引用、同名不覆盖、失败清理；
Mac 额外核对符号链接入口。ZIP 读取复用归档检查器的可选 `includeContent`。
覆盖帮助/版本、参数冲突与错误码、resolve 成功与非法来源、列表边界、不存在卡片、
`rm/clean --include-output`、空目录、运行中/已完成卡片、忙拒绝、严格边界，以及
批次中途 Ctrl+C（Windows 由 `tooling/scripts/cli-verify/send-ctrl-c.ps1` 向独立 cmd
控制台注入；Mac 给独立 CLI 一次 SIGINT 并等待暂停收尾）与取消后 `--resume-batch` 补齐。
媒体阶段两平台还覆盖完整/切片独立 SRT、独立弹幕 XML + ASS，以及弹幕默认清理保留双文件、
`rm/clean --include-output` 删除双文件。文本核验共用 `tooling/scripts/cli-verify/cli-verify-text.cjs`：
清空子 CLI 的 PATH 并指定 system，确认无需 FFmpeg；非零切点核对区间、SRT 裁剪和弹幕平移。
默认文本范围 27–95 秒，短样本缩短；无字幕轨或空文本记 SKIP。ASS 保留 5/8 秒显示尾部，
不要求条数与 XML 相同，也不把尾部越过切片末端误判为失败。2026-11-01 Mac 正式包
完整/切片字幕及弹幕、归零和双文件清理已通过；Windows 新增文本实机仍待验。
Mac 用六项短音频批次提供取消窗口，未观察到窗口标记 BLOCKED，不当作通过。
产物与报告写入 `apps/desktop-tauri/.tmp/cli-verify/<时间戳>/`。2026-11-01 Mac 当前离线
55 项通过（含 Skill ZIP 14 项）；共用套件独立入口同样通过，Windows 接入待实机。
回归暴露的 `--name-with-range` 非布尔值校验已提前至业务环境 IO 之前，稳定返回参数错误；
此前离线 39 项（含独立文本参数互斥）、35 项及
隔离/恢复/信号本地模拟已通过；2026-10-31 用户正常终端整轮 51 项通过，
唯一视频首边界断言误判已修正并用原日志/成品复验通过。短片段/字幕/弹幕、
忙拒绝/清理与 SIGINT 批次续传已验；附带字幕范围为空跳过，完整媒体和 GUI 全链路仍待验。
2026-11-01 用户正式包整轮记录为 77 PASS / 2 FAIL / 1 SKIP，原任务记录已恢复。
两处 FAIL 均为 Mac 脚本缺陷：关闭后缀用例未传 `--name-with-range false`，
续传产物计数正则未适配区间后缀。已修正参数构造和按结果路径逐项计数/核验；
关闭后缀修正已验证实际参数构造，真实导出新用例仍待复验，不把原错误命令当通过。
续传已用原 `logs/101` 与六份保留成品复核修正后的断言，均为 AAC、ffprobe
时长 5.015329 秒，复核通过；未重跑下载，原报告的历史失败状态保留。
操作、PATH 与异常恢复见 [macOS 验证指南](../../docs/桌面端CLI-macOS验证.md)。离线解析变体由
`cargo test -p asoul-cut-core --lib` 中的 `dash_segment_variants_are_distinguishable` 覆盖。

新增 IPC 命令同时更新 `src-tauri/build.rs`、`capabilities/default.json` 与 lib.rs
注册；自动生成的权限文件不手改。长任务先 reserve_job，监听就绪后派发，
cancel_job 只标记已预约任务，真正执行链负责关闭文件/回收进程后再返回。

## 无头命令行 asoul-cut-cli

- 架构：独立控制台进程 `src-tauri/cli`（bin `asoul-cut-cli`），只依赖
  `asoul-cut-core`，不链接 Tauri、不启动 WebView/Chromium；参数解析、业务
  适配、输出与二维码渲染全在 Rust。命令面：auth status/login/logout、
  resolve、export（`--recipe-file` / `--resume` / `--resume-batch`）、
  tasks（list/rm/clean）、skill export、diagnostics export。GUI 与 CLI 共用 core 的
  导出执行器与任务生命周期，
  差异只在适配层（CLI flags vs GUI IPC），禁止在任一适配层复制算法。
- 任务卡片（续传与 GUI 只读回溯）：core 模块 `cli_tasks`，卡片存
  app_data `cli-tasks/<id>.json`、批量清单 `batch-<id>.json`，CLI 独占写，
  GUI 只读 + 删除，绝不写 GUI 的 `download-tasks-v6`；CLI 工作目录隔离在
  `tasks/cli/<id>/`，默认目录与便携探测和 GUI 共用 `tasks::workspace`。
  运行器 `cli_tasks/run.rs`：独立 1.5s 心跳（陈旧阈值 30s）、进度 1s 节流落盘、
  固定 `<id>.guard` 上的 OS 独占文件锁防双开，原生句柄持有到终态或进程退出，
  guard 文件不可删除/重命名；`<id>.lock` 保存 pid/startedAt/guarded 元数据。
  无 guarded 标记的旧锁保留 30 秒心跳兼容保护；upsert 与删除共用 guard，
  删除持锁等到异步清理结束，release 只释放本进程所有权。
  普通卡片 IO 错误可恢复并提示，终态最多写三次后释放锁；
  卡片被外部删除（CARD_GONE）后进程安静中止（码 1）不复活卡片。
  GUI 经 `services/tasks/cliTaskCards.ts` + 独立 hook
  `ui/hooks/useCliTaskCards.ts` 拉取，只在 TaskCenter 渲染层按 updatedAt
  交错合并，不参与 GUI 队列忙态；行组件 `CliTaskRow.tsx` 无暂停/继续/重试，
  终端图标运行中引导 Ctrl+C、终态复制 resume 命令。活任务 resume/rm 返回
  TASK_BUSY → 退出码 6；卡片永不自动删除（`tasks rm/clean` 手动清）。
  删除路径契约：卡片 `recipe.workspaceRoot` 与 GUI recipe 同义，存的是
  `tasks/cli` 命名空间根，Rust 删除时先 join `<id>` 再做形态（cli/<id>）与
  授权根校验；`tasks rm/clean` 是独立进程，export 时对成品父目录的会话授权已
  随旧进程失效，`--include-output` 前必须按卡片 `result.outputPath` 重新会话
  授权。终端与 GUI 的任务/批次 id 一律展示完整 UUID（resume 只认完整值）。
- 登录：`auth login` 走 core 的扫码登录链路，二维码点阵来自 qrcode crate 并由
  CLI 自行用半块字符（▀▄█）紧凑渲染到 stderr：纵向 2 行模块合 1 行、横向每模块
  1 字符，匹配字符格约 1:2 的宽高比，整体约正方形（同官方 terminal-small 映射；
  二维码 URL 浏览器打开无效，仅可扫码，兜底走 `--qr-file` PNG 或 GUI），凭据写
  系统凭据库、与 GUI 共享。`auth login --force` 先退出再扫码用于换号；
  `auth logout` 清内存会话并删凭据，幂等、无确认交互。
  resolve/export 默认必须登录（匿名态仅低清晰度、字幕可能缺失），resolve 的
  `--allow-anonymous` 是唯一显式降级口子，输出带 loggedIn/degraded 标记。
  画质/音质上限随账号权限（大会员等）变化，未登录错误与 skill 排障小节均须
  说明这是 B 站侧限制。
- Rust 模块：`cli/src/{args,environment,output,auth,resolve,export,tasks,skill,diagnostics,help}.rs`
  （参数、设置读取、协议输出与命令适配）；core 的 `tasks::workspace`（工作区
  默认与便携探测，两端共享）、`cli_tasks`（任务卡/清单原子写、宽容读、心跳
  判活、锁与删除防护）；`core/src/skills.rs`（模板内嵌、占位符渲染和 ZIP）；
  `src-tauri/src/ai_skills.rs`（skill 版本信息与 ZIP 导出 IPC）、
  `shell_path.rs`（Windows 注册表/macOS 符号链接，GUI
  命令专用）。
- Skill 导出：`skills/asoul-cut-cli` 仅为源码母版，`include_str!` 编译进共享内核，
  GUI 与 CLI 共用 ZIP 生成并注入应用/CLI 版本和当前可执行文件绝对路径。
  `ai_skills_export_package` 返回 ZIP 字节，GUI 写入仍经原生授权文件 IPC；
  CLI `skill export --output <ZIP> [--json]` 在加载业务环境前执行，不需声明、
  登录、HTTP 或 FFmpeg，不创建应用数据目录；父目录须存在，ZIP 不覆盖，
  失败清理临时文件，JSON 返回 `version/cliPath/outputPath`。
  设置页只保留版本/入口和导出，不扫描或管理任何 Agent 安装目录。
  ZIP 包含完整 `SKILL.md`、`references/`、`examples/`，保留相对引用。
- 诊断日志导出：读写/轮转/报告统一在 core `diagnostics`（GUI 与 CLI 共用同一格式），
  `cli/src/diagnostics.rs` 的 `diagnostics export --output <TXT> [--json]` 在加载设置、
  声明、账号与网络前执行，无需登录/声明/GUI/FFmpeg；只定位目录与随包工具，父目录须存在，
  TXT 不覆盖，JSON 返回 `outputPath/logDirectory/bytes`。尚无日志时仍导出概要报告。
- 输出契约：`--json` 只写单份结果到 stdout、stderr 静默；`--json-events` 结果
  仍单份到 stdout、NDJSON 事件到 stderr；`auth login --json` 也输出扫码事件。
  机器模式 stdout 不得出现进度、警告或帮助文本；独立 `--help`/`--version`
  文本写 stdout，不接受机器模式，人工进度与二维码写 stderr。CLI 是独立进程，无 Chromium 句柄污染，
  但 `output` 模块仍是唯一写入口，改输出形态必须同步 skill 与 O01–O16 审查表。
- 切片精度：视频默认向外吸附当前轨道 sidx 边界，stream copy 不保证任意秒或
  逐帧精确。`--strict-boundaries` 只拒绝非法切点；原请求在吸附前校验最短
  0.1 秒及分 P 时长。`boundary` 事件携带 taskId/batchId、requested/actual；
  actualRange 是计划采用区间，release 的 result.durationSeconds 也为计划值，
  不能充当成品精度证据。内嵌 skill 母版维护于 `skills/asoul-cut-cli`，
  更新须保留 metadata 的版本/路径占位符，并同步参考手册与配方示例。
- 共享默认值边界：CLI 只读"选择类"偏好（字幕语言、输出目录、临时目录、回退
  策略）；是否产字幕/弹幕仍必须显式 `--with-subtitle` / `--with-danmaku`。
  选择在创建时冻结进 recipe（如 `companionSubtitle`），`--resume` 不依赖设置。
- Windows 控制台：`asoul-cut-cli.exe` 是 console 子系统，启动即 `set_console_utf8`
  输出 UTF-8。GUI 主程序 `main.rs` 的 `windows_subsystem` 与 CLI 无关，不要把
  两者混进同一条启动链路做假设。
- 安全语义：媒体 URL 只按 https、公网主机（拒绝内网/回环/保留地址）与无内嵌凭据
  校验，不限制域名后缀与端口（B 站签名 playurl 会轮换 CDN，含 `*.edge.mountaintoys.cn`
  等第三方 PCDN，逐个白名单会让整条轨道解析失败）；字幕与图片仍按域名后缀白名单。
  API/更新请求走显式主机模式（https + 443 + 指定主机）。
  CLI 输出目录授权用 `paths::grant_session`（进程内内存根，不落
  directory-grants.json，进程退出自动收回）；recipe 文件由 CLI 直接读取并按其
  父目录校验；skill ZIP 写入仅使用用户选择的 GUI 目录或 CLI 显式输出路径，
  不安装、覆盖或删除外部 Agent 的 skill 副本。
- Ctrl+C：首次取消当前任务并落盘为 paused（保留检查点与工作目录，可用
  `--resume` 续传），退出码 130；3 秒内第二次直接终止，卡片停留 running，
  靠 30s 心跳超时判死。
- 免责声明硬约束：CLI 与 GUI 共享 `desktop-settings-v2` 的
  disclaimerAccepted，CLI 未确认退出码 2，`--accept-disclaimer` 落盘同一设置项。
  GUI 额外核对 `disclaimerAcceptedVersion` 与当前应用版本，首次使用、旧记录
  缺少版本号或版本变化均强制弹窗，必须用户手动点击「已确认」并保存成功才能
  关闭；同一版本之后不自动弹出。CLI 的布尔确认不能代替 GUI 的版本确认。
  条款唯一来源是 `services/settings/disclaimer.ts`。
- 打包：Windows 的 `asoul-cut-cli.exe` 与 GUI 同级，保留 tools 与整目录绿色包语义，
  不附带 skills 模板目录。macOS 的 `.app` 自包含：
  `Contents/MacOS/asoul-cut-cli` 与 `Contents/Resources/tools/ffmpeg/ffmpeg`；
  GUI/CLI 的 skill 模板均已编入二进制，不需要 Resources/skills。
  终端符号链接直接指向包内 CLI，支持只拖 `.app` 到
  Applications。Mac 分发目录只放 `.app`，不再提供包外 wrapper/skills；
  打包回读校验该布局及包内 CLI 的 0755 mode。移动应用后重配链接，
  已安装 skill 的旧绝对路径需重新导出并按宿主方式更新/加载，应用不改写旧副本。
- 验收状态：隐藏 WebView 版本的任务卡链路已于 2026-10-11 在 Windows 11 真机
  全部验收通过（NDJSON 阶段齐全、resume 复用旧分块、Ctrl+C 落 paused、强杀后
  心跳判死、并发 resume 仅一个抢锁、批量跳过 completed、删除与 `--include-output`
  防护、分页边界）。原生 CLI 迁移后已复验（2026-10-24）：整段真实导出、20 秒
  切片、切片 + 附带字幕（SRT 落盘）、配方数组批量、强杀后接管续传、Ctrl+C
  落 paused 后续传、已完成任务跳过、旧卡片读取、工作区默认路径与重构前一致；
  GUI 经 Tauri IPC 走同一执行器（DevRegression 全部用例同日通过）。
  仍待验：O01–O15 其余分支（帮助一致性、auth 各态、弹幕/历史、严格边界、
  坏配方与部分失败、忙拒绝、卡片缺失、异常样本与错误码分型）、
  `--resume-batch`、正式打包产物完整链路、macOS 包内 CLI 与符号链接真机；
  杀软对未签名 launcher 的提示（发版观察项，不改变架构）。完整清单以
  [迁移进度](../../docs/桌面端内核下沉与CLI迁移进度.md) 为准。

## Windows 标题栏三模式

启动时（窗口仍隐藏，同步查询，不依赖事件循环）按以下顺序决策：

| 条件                                 | frame    | 方案                                                |
| ------------------------------------ | -------- | --------------------------------------------------- |
| `ASOUL_TAURI_NATIVE_FRAME=1`         | `native` | 系统原生标题栏，setup 中 `set_decorations(true)`    |
| `ASOUL_TAURI_FORCE_COMPAT=1`         | `compat` | 强制走降级路径（测试用，无需旧机器）                |
| WebView2 Runtime ≥ **123.0.2420.47** | `custom` | Rust subclass 自绘标题栏（默认，Win11 全特性）      |
| Runtime 缺失/过旧/版本查询失败       | `compat` | Tauri 标准方案：`data-tauri-drag-region` + 窗口 API |

- 版本门槛依据：Non-Client Region API（`ICoreWebView2Settings9`，
  CSS `app-region` 的根基）随 SDK 1.0.2420.47 GA，官方要求 Runtime 123.0.2420.47+。
  探测函数 `runtime_supports_nc_regions()`，用 `wry::webview_version()` 取四段版本号比较；
  查不到一律保守走 compat。
- custom 与 compat 视觉完全相同（同一套 DOM/CSS），仅交互来源不同；
  前端通过启动时 `get_runtime_info()` 返回的 `frame` 字段分流，`frame-<mode>` 类名区分样式。
- compat 模式：拖拽/双击最大化/8 向缩放全由 Tauri 内置提供，按钮调
  `minimize()/toggleMaximize()/close()`，hover 用普通 CSS `:hover`，
  模态遮罩通过摘除 `data-tauri-drag-region` 锁定拖拽；无 Snap Layouts 浮窗。
- custom 与 compat 在 Win11 上用户可感知差异极小，主要就是 Snap Layouts 浮窗
  及部分系统级窗口反馈（贴边动画、DWM 集成）。

### custom 模式机制（改前必读）

窗口树：顶层 tao 窗口 → `TAURI_DRAG_RESIZE_BORDERS`（tauri-runtime-wry 边框窗口）、
`WRY_WEBVIEW`/`Chrome_WidgetWin_0`（应用进程）→ `Chrome_WidgetWin_1`（浏览器进程，
不可跨进程 subclass）。链路要点：

1. CSS `app-region: drag`（仅 `.frame-custom` 下生效）让浏览器对标题栏点返回
   `HTTRANSPARENT`，命中回落到应用进程内的 webview 子窗口 subclass
   （安装时、`window_ready` 显示前各枚举一次；之后 100ms×50 快扫、1s×60 慢扫、
   ready 后 500ms×8 补扫异步子窗口；只有挂到 `Chrome_*` 宿主才判定就绪，
   `WRY_WEBVIEW` 仅是容器）。就绪前的交互由前端 JS 兜底，见第 9 条。
2. 该 subclass 在 `WM_NCHITTEST` 按几何返回 `HTCAPTION/HTMINBUTTON/HTMAXBUTTON/HTCLOSE`。
3. **顶层窗口的 `WM_NCHITTEST` 必须先调 `DefSubclassProc` 取默认结果**：Win11 阴影模式
   下 tauri 边框窗口只管顶边，其余三边与四角靠系统默认帧命中（隐形阴影边距）；
   只在默认返回 `HTCLIENT` 时覆盖标题栏条带，否则 8 向缩放会退化。
4. 三个按钮：`WM_NCLBUTTONDOWN` 一律消费（转发给父窗口会触发 DefWindowProc 的模态
   捕获循环，跨 HWND 时序竞态——最小化丢失、关闭偶发），`WM_NCLBUTTONUP` 时直接
   `PostMessageW`：最小化 `SC_MINIMIZE`、最大化/还原 `SC_MAXIMIZE/SC_RESTORE`、
   关闭 `WM_CLOSE`（走 Tauri CloseRequested）。最大化 DOWN 必须消费，
   否则 Win11 Snap Layouts 控制器接管导致点击消失；Snap 浮窗本身保留。
5. 双击最大化：tao 窗口类无 `CS_DBLCLKS`，不产生 `WM_NCLBUTTONDBLCLK`；
   自行用 `GetMessageTime/GetDoubleClickTime/SM_C*DOUBLECLK` 在 caption DOWN 上判定。
6. hover 高亮：app-region 内浏览器不发可靠鼠标消息，在每次 `WM_NCHITTEST`
   （不是 WM_NCMOUSEMOVE）经 `titlebar:hover` 事件把当前按钮推给前端 `.is-hovered`，
   `WM_NCMOUSELEAVE`（TrackMouseEvent TME_NONCLIENT）清除。CSS 不得再写 `:hover`，
   否则旧按钮 hover 残留导致两个高亮。
7. 原生气泡（"最小化/关闭"等）：拦截顶层与子窗口 `WM_NOTIFY` 的 `TTN_SHOW` 隐藏；
   前端控件不写 `title`，只保留 `aria-label`。
8. 模态遮罩：`set_modal_open` 原子标志为真时我们的子类对整栏返回 `HTCLIENT`，
   三个按钮（及双击最大化）无法激活；**不切换 CSS app-region**——切换会让
   Chromium 每次弹窗都销毁重建标题栏宿主窗口。HTCLIENT 放行后运行时自己的
   区域处理器仍答 `HTCAPTION`，所以弹窗时窗口仍可拖动（无害，常见桌面行为）。
   若将来被迫恢复 CSS 切换：重建发生在启动扫描结束之后，新宿主不会自带子类，
   按钮会静默失效；解决办法是在 `set_modal_open` 里立即 `attach_webview_subclasses`
   重挂一次，并启动短补扫（post-ready 阶段、500ms×8）接住更晚的重建。
9. **JS 兜底与就绪切换（防止"刚启动按钮点不动/永远关不掉"）**：子类是异步挂载的，
   窗口可见不等于原生链路已通。Rust 挂到 `Chrome_*` 宿主后一次性 emit
   `titlebar:native-ready`，前端启动时还须用 `is_titlebar_native_ready` 命令补查
   （事件可能早于监听）。custom 帧前端默认按 compat 方式渲染：真 `<button>` 调
   `minimize()/toggleMaximize()/close()`、`data-tauri-drag-region` 拖拽、
   `body.native-titlebar-pending` 下把 app-region 关成 no-drag 并允许 CSS `:hover`
   （这是第 6 条"不得写 :hover"的唯一例外，必须带 pending 前缀）；收到就绪后
   才切成纯展示 div 交回 Rust 非客户区路径。子类拦截 NCHITTEST 后浏览器收不到
   click，两种路径天然互斥、不会双发。扫描约 65s 超时也只是停在 JS 兜底，
   窗口始终可最小化/关闭；`window_ready` 在 show 前补扫一次，正常冷启动首帧即就绪。

### 几何双写约束

标题栏高度 40 DIP、按钮 3×46 DIP 同时硬编码在 Rust（`TITLEBAR_HEIGHT_DIP`、
`WINDOW_BUTTON_WIDTH_DIP`）与 `src/ui/components/layout/TitleBar/index.css`（`.titlebar`、`.window-controls`）。
颜色可随主题自由改；**改尺寸必须两处同步**，否则点击热区与视觉错位。
后续若主题系统要改尺寸，应让前端把几何传给 Rust 统一来源。

### ready-show 时序（消除启动闪烁）

窗口在 `tauri.conf.json` 中创建为 `decorations:false` + `visible:false`；
setup 只在不可见状态下决定帧类型（native 路径此时补 `set_decorations(true)`）。
前端在 React 17 的 `ReactDOM.render` 返回、DOM 已提交后直接调用
`window_ready`，Rust 才 `show()`。**不得等待 requestAnimationFrame 再显示**：
macOS 隐藏 WKWebView 可能暂停动画帧，形成“等显示才绘制、等绘制才显示”的循环，
表现为 Dock 有图标却无窗口。显示失败在启动入口捕获并打印错误。

窗口状态由锁定的 `tauri-plugin-window-state 2.4.1` 保存；只恢复尺寸、位置、
最大化和全屏，在帧模式确定后执行。禁止恢复 `VISIBLE` 或 `DECORATIONS`，
避免覆盖三模式选择和提前显示窗口。所有窗口数据位于新应用的系统目录。

## 验证

```powershell
pnpm dev:desktop                                    # 默认 custom（Win11 新 Runtime）
$env:ASOUL_TAURI_FORCE_COMPAT=1; pnpm dev:desktop   # compat 降级路径
$env:ASOUL_TAURI_NATIVE_FRAME=1; pnpm dev:desktop   # 原生帧
```

custom 实机门禁：拖拽、双击最大化/还原、三按钮（含最大化连点与关闭多次稳定性）、
8 向缩放、四角缩放、贴靠、Win+方向键、Snap Layouts 浮窗、单按钮 hover、
无文字气泡、弹窗时按钮锁死（拖拽保留、无窗口重建）、启动无闪烁。
**待验：Windows 10 真机**——旧 Runtime 应自动落 compat；新 Runtime 下重点核
8 向缩放（Win10 无 Win11 隐形阴影边距，tauri 边框窗口区域形状不同）。
窗口探测/模拟输入必须用真实 SendInput（SendMessage 探测浏览器 HWND 恒返回 HTCLIENT，
会误判）；GUI 应用需用户在自己终端启动，agent 终端启动会因沙盒 EBWebView 失败。
