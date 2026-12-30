# asoul-cut

> **本软件永久免费。任何收费售卖、付费代下、会员解锁渠道均与作者无关，谨防受骗。**

B 站视频下载与切片工具仓库，包含浏览器插件与 Tauri 桌面端两个应用。

- 浏览器插件：在 B 站视频页选择时间区间，使用 ffmpeg.wasm 在浏览器端裁剪合成后下载。
- 桌面端：使用 Tauri 2 与 Rust 原生下载链路，支持视频、音频、字幕与批量能力。

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `apps/extension/` | Chrome / Edge Manifest V3 浏览器插件 |
| `apps/desktop-tauri/` | Tauri 2 桌面应用 |
| `docs/` | 架构、桌面规划、批量下载、版本更新等维护文档 |
| [tooling/scripts/](./tooling/scripts/README.md) | 按 `tauri/`、`cli-verify/`、`checks/` 分类的辅助脚本与独立工具 |

## 开发

开发基线为 Node 18，仓库使用 pnpm workspace。

```bash
nvm use
corepack enable
pnpm install --frozen-lockfile

# 插件
pnpm dev:extension
pnpm build:extension
pnpm check:extension

# 桌面端（Tauri，首次需 Rust 1.98.1；Windows 另需 VS Build Tools）
pnpm dev:desktop
pnpm build:desktop
pnpm check:desktop

# 全量：pnpm build 依次构建插件和桌面端；pnpm check 检查两端及文档链接
pnpm build
pnpm check
```

插件开发时，Chrome/Edge 加载 `apps/extension/build/asoul-video-cut-v3/`。修改 content script/background 后需刷新扩展和 B 站页面。

插件所需的 ffmpeg-core 文件不入 Git 仓库，`pnpm install` 会通过 postinstall 从已锁定的 `@ffmpeg/core` / `@ffmpeg/core-mt` 依赖自动同步到 `apps/extension/public/vendor/multi/`（多线程）与 `apps/extension/public/vendor/single/`（单线程）；也可手动执行 `pnpm sync:ffmpeg-core`。

桌面端主链路已跑通：解析、视频/音频（AAC/FLAC/杜比 EC-3）/字幕、分块恢复、输出预检、扫码登录与系统凭据库（Keychain / Credential Manager）；Rust reqwest/tokio 负责下载，双平台随包固定版本 FFmpeg（Windows 另附 WebView2 bootstrapper）。当前剩余为发布前实机验收。

桌面端系统要求：Windows 10 1809 或更高版本（x64）；macOS 14 Sonoma 或更高版本（Intel x64 / Apple Silicon）。macOS 14 并非所有旧款 Mac 都能升级，发布前请先确认设备处于 Apple 支持的机型范围。应用设置、窗口状态和任务记录存放在系统应用数据目录，覆盖应用文件不会清除这些数据；Windows 下载临时文件默认放在解压目录的 `cache/` 内（解压到 Program Files 等不可写位置时自动改用系统缓存目录，也可在设置中手动指定）。整个解压后的文件夹可以随意移动或改名：下次启动时会提示是否让未完成任务的下载分片跟随到新位置（也可选择放弃旧分片重新下载，并设置以后自动跟随）。

## 文档导航

- **参与开发 / AI 协作**：先读 [AGENTS.md](./AGENTS.md)，架构细节见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
- **插件开发**：见 [apps/extension/AGENTS.md](./apps/extension/AGENTS.md)。
- **桌面端开发**：见 [apps/desktop-tauri/AGENTS.md](./apps/desktop-tauri/AGENTS.md)。
- **插件安装与用户说明**：见 [apps/extension/使用阅读注意事项.txt](./apps/extension/使用阅读注意事项.txt)，或《插件使用（帮助）文档》：<https://my.feishu.cn/wiki/GznUwlKBPixDyMkvgGScUjHGnud>。

## 隐私与数据处理

本项目不设自建后端服务器，下载链路直接连接 B 站接口与 CDN。具体数据处理如下：

- **浏览器插件**
  - 下载统计/行为上报代码默认关闭（`apps/extension/src/utils/dataReport.ts` 中 `isReport = false`），不会发送统计请求。
  - **主题分享、图片上传与在线共享主题**功能已下线，不再使用，仅保留历史代码；代码中对应的第三方云服务地址（`4c39en.lafyun.com`、`oss.lafyun.com`）及相关调用不会作为现有功能使用。
  - 开启 Live2D 周边功能时，会从 jsDelivr 拉取远程 Live2D 配置（`cdn.jsdelivr.net`）。
- **桌面端与 CLI**
  - 登录凭据只保存在系统凭据库（Windows Credential Manager / macOS Keychain），Cookie 不写入普通文件。
  - 设置、任务记录与诊断日志存放在系统应用数据目录；导出的诊断信息不包含 Cookie、Authorization 或签名 URL。
  - 版本更新检查会请求 Gitee 上 `TheSecondAkari/asoul-cut-desktop-info` 仓库的更新清单；媒体处理使用随包的本地 FFmpeg，不上传文件。

## 许可

本项目按 [GNU General Public License v3.0](./LICENSE) 发布（当前为临时许可，后续可能调整，请以仓库最新 `LICENSE` 为准）：

- **允许**：任何人以任何目的使用、修改与分发本项目，包括商业用途。
- **要求**：分发本项目或其修改版时，必须以 GPL-3.0 相同许可开放对应源代码，附带许可证全文与版权声明，且不得附加额外限制。
- **不提供担保**：软件按"现状"提供，不附带任何明示或默示担保。

软件著作权归作者所有；本许可不授予商标、名称与标识的使用权。

仓库随附的第三方代码、二进制与美术素材不适用上述 GPL-3.0 授权，其版权归各自权利人所有，清单与来源见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
