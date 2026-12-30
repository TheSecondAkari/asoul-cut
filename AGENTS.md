# AGENTS.md - 仓库协作入口

## 当前状态

本仓库使用 pnpm monorepo，浏览器插件位于 `apps/extension`，桌面应用位于 `apps/desktop-tauri`。

- 插件：React 17 + TypeScript + Arco + Webpack 5，仅 Chrome/Edge Manifest V3。
- 桌面：Tauri 2 + React 17 + TypeScript + Vite；Rust 负责 HTTP 下载、文件、凭据与媒体进程，仅 ffmpeg 保持 sidecar。Windows 11 自绘标题栏门禁已通过，正式链路已接通，当前剩余为发布前实机验收与 GB/限速/断网/跨签名压测。
- 早期 Neutralino 桌面实现（原 `apps/desktop`）已于 2026-10-07 经用户批准移除；Git 历史可查，桌面端唯一实现为 Tauri 工程。
- 已使用 pnpm workspace。仓库要求 Node `>=18`，推荐验证版本为 Node `18.20.7` + pnpm `8.15.9`。

## 修改入口

| 任务                               | 先读                                                           |
| ---------------------------------- | -------------------------------------------------------------- |
| 插件代码、资源、构建               | [apps/extension/AGENTS.md](./apps/extension/AGENTS.md)         |
| 桌面代码、Rust、绿色包、发版与检查 | [apps/desktop-tauri/AGENTS.md](./apps/desktop-tauri/AGENTS.md) |
| 当前数据流与模块职责               | [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)                 |
| 桌面规划与后续阶段                 | [技术方案](./docs/桌面应用与浏览器插件技术方案.md)             |
| 插件功能向桌面对齐                 | [能力对齐方案](./docs/桌面端插件能力对齐方案.md)               |
| 合集与多 P 批量下载规划            | [批量下载方案](./docs/桌面端合集与多P批量下载方案.md)          |
| 统一待下载卡片与全局偏好重构       | [交互重构方案](./docs/桌面端统一待下载任务交互重构方案.md)     |
| 桌面视觉、主题与独立原型           | [视觉与主题设计方案](./docs/桌面端视觉与主题设计方案.md)       |
| 版本更新检查、发版与双平台 CI      | [版本更新检查方案](./docs/桌面端版本更新检查方案.md)           |
| 共享 Rust 内核与原生 CLI 迁移      | [迁移方案](./docs/桌面端内核下沉与CLI去WebView评估.md)         |
| 内核迁移任务与 CLI 全命令输出审查  | [任务与进度](./docs/桌面端内核下沉与CLI迁移进度.md)            |
| 辅助脚本分类、用途与执行入口       | [脚本导航](./tooling/scripts/README.md)                         |

进入模块前显式读取对应指南，不依赖工具自动发现嵌套规则。人与 AI 共用这些入口；不另建重复知识库或聊天记录摘要。

## 根目录命令

```bash
nvm use                 # 使用 .nvmrc 的 Node 18.20.7 （可选）
corepack enable         # 启用 corepack 管理 pnpm 版本 （可选）
pnpm install --frozen-lockfile
pnpm dev                # 默认启动插件开发服务（同 dev:extension）
pnpm build              # 依次构建插件与桌面端
pnpm check              # 全量检查：插件 + 桌面端 + 文档（插件检查依赖已有构建产物）
pnpm dev:extension      # 插件 webserver + 热更新；改 background/content 后需手动刷新
pnpm build:extension    # 仅构建插件
pnpm check:extension    # 检查插件类型和当前构建产物
pnpm dev:desktop        # 启动 Tauri 桌面（tauri dev + Vite 1420）
pnpm build:desktop      # 当前原生主机绿色 zip；Mac universal / Windows x64
pnpm check:desktop      # 桌面前端、Rust/clippy、分层/IPC/DEV 与文档
pnpm release:desktop    # 打 tauri-v<version> tag 并推送，触发双平台 CI 发版（:dry 预演；GitHub Release + Gitee）
pnpm release:desktop:local  # CI 发布失败兜底：本机解压 GitHub artifact 并发布到 Gitee
pnpm release:extension  # 打 extension-v<version> tag 并推送，触发插件 CI 构建与 GitHub Release（:dry 预演）
pnpm package:extension  # 打包当前插件构建产物为 zip 与 SHA256SUMS.txt（输出到 apps/extension/release/）
pnpm icons:generate     # 从 assets/app-icon-source.png 派生插件与桌面全部图标
pnpm icons:generate --rounded     # 所有图标统一裁透明圆角
pnpm icons:generate --no-rounded  # 关闭圆角处理（不撤销母图已有圆角）
pnpm sync:ffmpeg-core   # 从已锁定依赖同步插件 ffmpeg-core 资源到 public/vendor（pnpm install 时自动执行）
pnpm check:docs         # 检查维护文档的本地链接
pnpm verify:cli         # CLI 分支回归（Windows / macOS；Mac 在线链路需正常终端）
pnpm pack:changes       # 当前改动文件打成 ZIP，保留仓库目录结构
pnpm pack:changes --dry-run  # 仅预览打包文件清单
```

`pack:changes` 使用 Git 收集相对 HEAD 的当前改动（含已暂存）及未忽略的新增文件，
以当前磁盘内容打包，ZIP 内路径相对仓库根；需要 Git 与已有 pnpm 依赖，不需要配置
Git 身份。默认输出根目录 `asoul-cut-changes-<UTC时间>.zip`（已忽略），
可用 `--output "路径.zip"` 指定，相对路径以仓库根为基准；不覆盖已有同名文件，
也不把旧改动包再次打包。已删除及改名的旧路径只打印清单，接收方需手动删除；
解压覆盖不能同步删除。没有可打包文件时不创建空 ZIP；Windows/macOS 共用 Node 脚本。

图标圆角由 `tooling/scripts/generate-icons.cjs` 中的 `defaultRounded` 统一控制，
默认关闭；上述命令行参数可覆盖。开启时以边长 22% 为圆角半径，不添加留白、
不改写母图。插件 PNG、桌面 PNG、Windows ICO 与 macOS ICNS 使用同一处理结果；
生成后需重新构建对应应用。

插件开发与生产构建均输出 `apps/extension/build/asoul-video-cut-v3/`。开发服务器默认 `http://localhost:3000`，`PORT` 可覆盖。改 content/background 后必须手动刷新扩展并刷新 B 站页面；构建检查不能代替真实页面验证。

跨机器文件复制（如 Mac→Windows）后，若 `git status` 显示一批文件已修改但 `git diff` 内容为空，属于 CRLF/LF 行尾与索引 stat 缓存造成的假改动，运行 `git fixstat` 即可：该别名只刷新内容哈希一致文件的索引，不碰真实改动、暂存区与未跟踪文件。别名注册在本仓库 `.git/config`（全局注册命令见仓库配置）；跨机器同步优先走 git commit/pull，避免直接复制文件。

## 全局约束

- 先判必要性再动手：产品定位是 B 站视频下载工具，衡量标准是好用、高效、易用。收到功能需求时先评估必要性、实现与长期维护成本是否相称，不无脑堆功能；需求范围偏大或收益存疑时（例如一次性场景、给开发/测试入口叠加产品级的信息维护逻辑），先向用户二次确认真实意图与边界，确认值得做再实施。DEV 回归等测试入口只服务开发期批量评测与回归，够用即止，不承担用户侧信息管理，不把辅助工具做成第二套产品。
- 插件必须保持独立可用，不能为了桌面版移除其主链路。
- 不覆盖手工改造的 `apps/extension/public/vendor/worker.js`，不轻易开启混淆。
- 不顺手清理技术债、不升级插件 React、不改现有业务行为；目录、依赖、功能分步处理。
- Node 18 是原插件锁定依赖的最低基线；更高版本可使用，但 Node/pnpm 升级仍需单独验证 Windows 和 macOS。
- 根目录 `tooling/` 仅放检查和构建辅助，不放插件业务代码；生成目录、依赖和秘密不提交。
- 新应用只共享经过验证的纯逻辑，不强行共享 UI 或运行时。
- 桌面功能、配置、路径、进程、存储和打包变更必须同时评估 Windows 与 macOS；平台实现可以分支，但不能只按当前开发机行为设计。无法实测的平台要明确记录待验项，不能推定通过。
- 插件已经长期实际使用；桌面实现同类媒体能力时，先追踪插件现有链路并优先复用其功能语义、处理顺序和边界经验，再替换浏览器专属机制或已确认缺陷。
- 修改架构/路径/命令时同步指南及现状文档；历史文档明确路径基准。
- 检查必须失败返回非零；未运行、缺环境和手测待办明确记录，不报告为通过。
- 验证适度、及时交付：功能实现后完成与本次改动相称的必要检查即可交付用户体验，不自行扩展为全面发布验收。已通过的检查仅在相关代码变化、新失败或明确疑点出现时重跑。浏览器、原生连接或测试环境同一阻碍连续尝试两次无进展，就停止该验证路径，说明已实现内容、受阻原因和待验项，继续其他必要工作；不为追求“全部验证通过”反复切换工具或搭建庞大临时测试环境。发现有证据的功能或数据安全缺陷仍须修复并针对性复验；完整双平台、长时间和发布前验收按用户明确安排执行。
- 不覆盖用户未提交/已暂存改动，不主动提交或发布；重大功能先维护方案。
