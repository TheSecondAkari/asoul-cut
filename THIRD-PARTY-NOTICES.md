# 第三方组件与素材声明

本项目源代码按 [GPL-3.0-only](./LICENSE) 发布，但仓库与分发包中**包含部分不由本项目作者创作的第三方代码、二进制和素材**。这些内容的版权归各自权利人所有（**包括官方权利方以及粉丝二创作者**），**不属于本项目 GPL-3.0 授权范围**，分别适用其原始许可或授权条款。本文件用于说明归属与来源，不构成对任何第三方内容的再授权。

如您是相关内容的权利人（官方或二创作者）且认为本项目的收录或使用不当、需要补充署名或授权说明，请通过仓库 Issues 联系，作者会及时移除、调整或补充标注。

## 1. 随仓库分发的二进制

| 文件 | 项目/版本 | 许可 | 说明 |
| --- | --- | --- | --- |
| `vendor/ffmpeg/win32-x64/ffmpeg.exe`、`ffprobe.exe`；`vendor/ffmpeg/darwin-universal/ffmpeg`、`ffprobe` | FFmpeg 7.1 | GPL-3.0 | 定制裁剪构建（`--enable-gpl --enable-version3`）。由作者维护的开源构建仓库 <https://github.com/TheSecondAkari/FFmpeg-Builds>（fork 自 <https://github.com/FFmpeg-Builds/FFmpeg-Builds>）编译产出，构建脚本与配置见该仓库；FFmpeg 对应源码为官方 7.1 发布 <https://ffmpeg.org/releases/ffmpeg-7.1.tar.xz>，完整构建参数可通过随包二进制 `ffmpeg -version` 查看 |
| `apps/extension/public/vendor/multi/ffmpeg-core.js`、`ffmpeg-core.wasm`、`ffmpeg-core.worker.js`、`single/ffmpeg-core.js`、`single/ffmpeg-core.wasm` | `@ffmpeg/core` / `@ffmpeg/core-mt` 0.12.10 | GPL-2.0-or-later | 与 npm 官方发行文件一致（未修改）。不入 Git 仓库，由 `pnpm install` 的 postinstall（`pnpm sync:ffmpeg-core`）从已锁定的 npm 依赖复制到 `public/vendor/{multi,single}/`。上游：<https://github.com/ffmpegwasm/ffmpeg.wasm>，其对应 FFmpeg 源码与构建脚本见上游仓库 |
| `apps/extension/public/vendor/worker.js` | `@ffmpeg/ffmpeg` 0.12.15 修改版 | MIT | 手工修改 import 路径以适配扩展环境；上游：<https://github.com/ffmpegwasm/ffmpeg.wasm> |
| `vendor/webview2/win32-x64/MicrosoftEdgeWebview2Setup.exe` | Microsoft Edge WebView2 Bootstrapper | Microsoft 软件许可条款 | 仅用于 Windows 环境安装 WebView2 Runtime；分发与使用受 Microsoft 条款约束 |

## 2. 浏览器扩展 Live2D 周边模块

位于 `apps/extension/public/live2d/`，均为可选周边功能（默认关闭）。

| 文件 | 作者/来源 | 许可 | 说明 |
| --- | --- | --- | --- |
| `lib/live2d_display/live2dcubismcore.min.js`、`live2d.min.js` | Live2D Inc. | Live2D Proprietary Software License（非开源） | Live2D Cubism Core 运行时；仅可按 Live2D 官方协议使用，不适用 GPL-3.0 |
| `lib/live2d_display/pixi.min.js` | pixi.js v5.3.6 | MIT | 文件头保留原许可声明 |
| `lib/live2d_display/index.min.js`、`unsafe-eval.min.js` | pixi-live2d-display | MIT（上游） | 上游：<https://github.com/guansss/pixi-live2d-display> |
| `lib/pio/pio.js`、`lib/pio/pio.css` | Dreamer-Paul 原创，journey-ad 修改 | GPL-2.0（文件头声明） | 与项目 GPL-3.0 版本不同，保持原文件声明，不纳入本项目 GPL-3.0 |
| `lib/pio/pio_sdk4.js` | jupiterbjy 修改（Pio 的 SDK 支持脚本） | 未单独声明（沿用 Pio 的 GPL-2.0） | — |
| `lib/TweenLite.js` | GreenSock（v1.20.2） | GreenSock Standard License | <https://greensock.com/standard-license> |
| `lib/load.js`、`lib/pio/avatar.png` 等其余文件 | 来源见文件内注释 | 以原作者发布为准 | 加载器/胶水逻辑与相关图片资源 |

## 3. 美术、角色与音频素材

以下素材用于粉丝向主题与 Live2D 形象功能，**不随本项目 GPL-3.0 授权**，亦不代表作者声称拥有相关权利。除官方素材外，其中还包含**粉丝二创作者**创作的改模、绘制、抠图、动图、剪辑、配音等作品；官方素材的权利归官方权利方所有，二创作物的著作权及相关权益归各二创作者本人所有，二者相互独立：

| 路径 | 内容 | 权利归属 |
| --- | --- | --- |
| `apps/extension/public/live2d/models/` | A-SOUL 角色 Live2D 模型、动作、纹理、改模与语音 | A-SOUL 相关权利方 / 二创作者（模型提取、改模、动作与语音剪辑等作者，部分待逐一确认） |
| `apps/extension/public/live2d/assets/` | Live2D 界面装饰、角色头像与表情图片 | 原画师 / 二创作者 / A-SOUL 相关权利方（部分来源待确认） |
| `apps/extension/public/assets/`、`apps/extension/public/assets2/` | A-SOUL 相关角色图片、动图及其他主题图片 | A-SOUL 相关权利方 / 原画师与二创作者（部分来源待确认） |
| `apps/extension/public/wuwa/` | 《鸣潮》主题图片 | 库洛游戏及相关权利方 / 二创作者（如有） |
| `apps/desktop-tauri/public/icons/B站大会员.png` | B 站大会员图标 | 哔哩哔哩（bilibili） |

仓库中部分二创素材未能逐一确认并标注原始作者；若您是该素材的作者，欢迎通过 Issues 联系补充署名信息或要求移除。扩展界面中引用但未打包进仓库的图片（如 B 站图床外链）同样归其原权利人（含二创作者）所有。

## 4. 其他依赖

- 两端的 npm 依赖（React、Arco Design、Axios、dayjs 等）与 Rust 依赖（Tauri、reqwest、tokio 等）均通过包管理器引入，各自遵循其包元数据与随附 LICENSE；主要为 MIT / Apache-2.0 / BSD 等宽松许可。
- `src`、`core`、`cli`、`tooling` 等目录下由本项目作者编写的代码，除上面单独列出的第三方文件外，均按 GPL-3.0-only 授权。
