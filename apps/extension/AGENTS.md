# AGENTS.md — AI 协作指南

> 先读仓库根 [AGENTS.md](../../AGENTS.md),再读本插件指南。本文源码路径、命令和构建产物均归属 `apps/extension/`;架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
> 维护约定:当架构、铁律、关键路径发生变化时,**同步更新本文件**。

---

## 1. 这是什么项目

一个 **B 站(bilibili)视频切片下载浏览器扩展**,主题为虚拟团体 A-SOUL。

- **唯一主功能**:在 B 站视频页注入悬浮按钮,选择时间区间,下载该区间的视频/音频切片(或纯视频画面、纯音频),用 **ffmpeg.wasm** 在浏览器端裁剪 + 合成 MP4/M4A。
- 支持最高 4K、DASH(主路径)与 FLV(旧路径)两种源。
- 附带主题装扮、Live2D 形象等周边功能(非核心)。
- Live2D 仅保留模型、动作、固定提示与语音等交互；GPT 自动回复、工具栏回复按钮、后台请求及对应域名权限已下线。
- 旧的"浏览器屏保"功能已移除,不再维护。

技术栈:**React 17 + TypeScript + Arco Design + Webpack 5**,Chrome Extension **Manifest V3**。

---

## 2. ⚠️ 开发铁律(最容易踩、且代码里看不出来的坑)

1. **改 content script / background 后,必须手动到浏览器扩展管理页点"刷新"**。项目有热更新,但 `background` 与 `contentScript` 不在热更新范围(见 [webpack.config.js](./webpack.config.js) 的 `notHotReload`),不手动刷新插件改动不生效。
2. **`public/vendor/worker.js` 是手工改造过的文件,不要用 npm 包内容直接覆盖**。它来自 `@ffmpeg/ffmpeg/dist/esm/worker.js`,被手动改了 import 路径才能在扩展环境加载(见 [ffmpeg.ts](./src/pages/Content/modules/partdown/utils/ffmpeg.ts) 第 48 行注释)。
3. **生产构建默认关闭代码混淆**。[utils/build.js](./utils/build.js) 里 `encrypt = false`,**不要轻易开启**:开启会(a)破坏 ffmpeg 某些方法的执行,(b)导致应用商店审核不通过,(c)体积 +17MB、编译变慢。
4. **SharedArrayBuffer / 多线程依赖 COOP/COEP 响应头,这些头是用 declarativeNetRequest 动态注入的,不在 manifest 里**。见 [bilibiliRequestV3.ts](./src/pages/Background/bilibiliRequestV3.ts)。受设置项 `enableCOIsolation` 控制,默认关闭。
5. **只维护 Manifest V3**。Chrome 已不支持 MV2,V2 的 manifest、`bilibiliRequestV2.ts`、V2 图标与构建分支均已移除;构建固定输出 `build/asoul-video-cut-v3/`,**新功能只做 V3**。
6. **下载文件不走 `chrome.downloads`**(manifest 无该权限)。最终保存用"隐藏 iframe + `<a download>` 点击"实现,见 [common.ts](./src/pages/Content/modules/partdown/utils/common.ts) 的 `downFileToLocal`。改动保存逻辑务必知道这点。
7. **核心下载 + ffmpeg 合成全部跑在注入 B 站页面的 content script 里**,不在 background/offscreen。内存峰值高的根因就在这。
8. **没有自动化业务测试**。现有 `pnpm check:extension` 仅检查 TypeScript 与构建资源。任何改动仍要手动加载扩展、在真实 B 站视频页验证,务必谨慎。
9. **核心 content script 走 manifest 静态声明,只有 Live2D 走动态注册**。`contentScript.bundle.js` 在 [src/manifest/v3/manifest.json](./src/manifest/v3/manifest.json) 的 `content_scripts` 里声明,浏览器保证注入;Live2D 用独立动态 ID `live2d`(开=register、关=unregister,逻辑在 [contentConfig.ts](./src/pages/Background/contentConfig.ts))。动态注册默认持久化、浏览器重启/版本更新都保留且**不会随 ID 改名自动清理**——SW 启动时 `cleanupUnknownContentScripts()` 会按白名单 `ACTIVE_SCRIPT_IDS` 注销所有历史/陌生 ID。新增动态脚本 ID 必须加进白名单;绝不要把脚本注册成空 `js/css`(会报错)。
10. **实际下载前按插件版本手动确认软件声明**。DASH 视频/音频、FLV、仅字幕及断点重连入口共用 [useDownloadDisclaimer.tsx](./src/pages/Content/modules/partdown/hooks/useDownloadDisclaimer.tsx)。版本取 `chrome.runtime.getManifest().version`，确认记录存 `chrome.storage.local` 的 `downloadDisclaimerAcceptedVersion`；每个版本首次下载须确认并保存成功后才继续原操作，取消不下载，打开面板/解析不弹窗。确认条件仅判断插件版本，组件卸载时放弃等待中的操作。条款须与桌面端 [disclaimer.ts](../desktop-tauri/src/services/settings/disclaimer.ts) 同步，插件不依赖桌面工程的运行时或 UI。

---

## 3. 常用命令

```bash
# 以下命令从仓库根运行
pnpm install --frozen-lockfile

# 开发(默认 V3,启动 webserver + 热更新)
pnpm dev:extension  # 改 background/content 后需手动刷新插件

# 构建生产包(输出 apps/extension/build/asoul-video-cut-v3/)
pnpm build:extension

# 先构建后检查类型、manifest 和静态资源完整性
pnpm build:extension && pnpm check:extension

# 发布：打包当前构建产物为 zip + SHA256SUMS（输出 apps/extension/release/，已忽略）
pnpm package:extension
# 发版前在 apps/extension/release_notes.json 填写本版本更新说明
# 预演/推送 extension-v<version> tag，触发 release-extension.yml 仅发布到 GitHub Release
pnpm release:extension:dry
pnpm release:extension

# 更换插件图标(与桌面端共用仓库根 assets/app-icon-source.png 一张母图)
pnpm icons:generate  # 派生 src/assets/img/icon-34.png 与 icon-128.png，勿手改这两个文件
pnpm icons:generate --rounded  # 插件与桌面全部图标统一裁透明圆角；--no-rounded 关闭

# 体积分析(在 apps/extension 内运行,端口 8888 打开 bundle analyzer)
pnpm analyze

# 代码格式化(在 apps/extension 内运行)
pnpm prettier
```

加载方式:浏览器扩展页 → 开发者模式 → "加载已解压的扩展程序" → 选 `apps/extension/build/asoul-video-cut-v3/`。
适配浏览器:**Chrome / Edge**(均 Chromium 内核)。Firefox/Safari 未适配。

---

## 4. 架构地图(30 秒速览)

扩展四个入口(对应 webpack 四个 entry):

| 入口               | 路径                                                                         | 职责                                                                        |
| ------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **content script** | [src/pages/Content/modules/partdown/](./src/pages/Content/modules/partdown/) | **核心**。注入 B 站视频页,下载 UI + 下载 + ffmpeg 合成全在这                |
| **background**     | [src/pages/Background/index.js](./src/pages/Background/index.js)             | service worker:消息路由、Live2D 动态注册/注销(含历史注册自愈)、DNR 规则开关 |
| **options**        | [src/pages/Options/](./src/pages/Options/)                                   | 设置页(完整配置 + 主题预览)                                                 |
| **popup**          | [src/pages/Popup/](./src/pages/Popup/)                                       | 工具栏弹窗(精简设置)                                                        |

主数据流(DASH 主路径):

```
B站视频页
  └─ inject.tsx 注入悬浮按钮,拉取 pagelist + playurl 拿到 dash 流信息
       └─ DownloadVideo.tsx 用户选区间 → 计算字节范围(mp4Utils 解析 sidx)
            └─ detailed-fetch-blob.ts 用 fetch(Range) 分块下载 m4s(数据进 JS 堆)
                 └─ encodeVideoMP4() 把 blob writeFile 进 ffmpeg(MEMFS)→ exec 裁剪合成 → readFile
                      └─ common.ts downFileToLocal() 用隐藏 iframe 触发浏览器保存
```

> 完整模块职责、数据流细节、关键决策原因见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。

---

## 5. 关键设置项(存于 `chrome.storage.sync`)

| key                                             | 含义                                                          | 默认  |
| ----------------------------------------------- | ------------------------------------------------------------- | ----- |
| `enableDownload`                                | 下载功能总开关(约等于整个插件开关)                            | true  |
| `enableSingleVersion`                           | ffmpeg 线程模式:`true`=单线程(稳)、`false`=多线程(快但易错)   | true  |
| `enableCOIsolation`                             | 是否注入 COOP/COEP(强制支持多线程 SAB;可能影响 B 站页面)      | false |
| `enableLive2d`                                  | 是否加载 Live2D 形象(动态 ID `live2d` 的 register/unregister) | false |
| `themeConfig` / `LocalThemes` / `NetWorkThemes` | 主题装扮配置                                                  | —     |

> 大数据(如 `userImgs`)走 `chrome.storage.local`;切片历史走页面 `localStorage`。无集中状态管理(仅 1 个 unstated-next 容器 [LocalImgModel.ts](./src/models/LocalImgModel.ts))。
> 失败诊断快照存 `chrome.storage.local` 的 `as-cut-diagnostics`(最近 7 条,同视频同原因覆盖写),只在解析/下载失败时写入,仅由使用者点「导出诊断信息」导出纯文本([diagnostics.ts](./src/utils/diagnostics.ts))。导出内容只含 CDN 域名/路径、HTTP 状态、Content-Range、sidx 过程事件与关键设置,不得加入签名 query、Cookie 或账号信息。

---

## 6. 修改指引(常见任务从哪下手)

| 想做的事                    | 入手文件                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 改下载/合成逻辑(DASH)       | [DownloadVideo.tsx](./src/pages/Content/modules/partdown/DownloadVideo.tsx)                                                  |
| 改 range 分块下载           | [detailed-fetch-blob.ts](./src/pages/Content/modules/partdown/utils/detailed-fetch-blob.ts)                                  |
| 改 ffmpeg 加载/参数         | [ffmpeg.ts](./src/pages/Content/modules/partdown/utils/ffmpeg.ts) + `DownloadVideo.tsx` 的 `encodeVideoMP4`/`encodeVideoAAC` |
| 改字节范围/sidx 解析        | [mp4Utils.ts](./src/pages/Content/modules/partdown/utils/mp4Utils.ts)                                                        |
| 改最终保存方式              | [common.ts](./src/pages/Content/modules/partdown/utils/common.ts) `downFileToLocal`                                          |
| 改设置项 UI                 | [ConfigForm/index.tsx](./src/components/ConfigForm/index.tsx)                                                                |
| 改 background 消息/路由     | [Background/index.js](./src/pages/Background/index.js)                                                                       |
| 改 COOP/COEP 或下载代理 DNR | [bilibiliRequestV3.ts](./src/pages/Background/bilibiliRequestV3.ts)                                                          |
| 改权限/host/资源            | [src/manifest/v3/manifest.json](./src/manifest/v3/manifest.json)（`src/assets/img/icon-*.png` 为生成产物，改图走根目录 `pnpm icons:generate`，勿直接替换） |
| 改主题/装扮                 | [config.tsx](./src/pages/Content/modules/partdown/config.tsx) + [components/ConfigForm/](./src/components/ConfigForm/)       |

---

## 7. 技术债 / 待清理清单(梳理时记录,后续单独低风险处理)

> 这些不影响当前功能,**不要在做其它任务时顺手乱动**;清理应走独立提交并逐项验证。

| 项                   | 位置                                                                                                                                         | 说明                                                                                                                                                          | 建议                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 死代码(旧版下载实现) | [detailed-fetch-blob-old.ts](./src/pages/Content/modules/partdown/utils/detailed-fetch-blob-old.ts)                                          | `-old` 后缀,疑似无引用                                                                                                                                        | 确认无 import 后删除                                  |
| 内存峰值高           | 下载层 + `encodeVideoMP4`                                                                                                                    | 见 [docs/磁盘化与内存优化技术方案.md](../../docs/磁盘化与内存优化技术方案.md)                                                                                     | 独立大功能,走方案文档 + 验证                          |

---

## 8. 重大功能的协作方式(轻量 spec 流程)

本项目体量小,**不引入完整 openspec 框架**,但保留其"先写方案再动手"的精神:

- 重大功能(影响多文件 / 有架构决策 / 难回退)开工前,在 `docs/` 下写一份方案文档。
- 模板参考已有的 [docs/磁盘化与内存优化技术方案.md](../../docs/磁盘化与内存优化技术方案.md):**背景 → 现状 → 方案对比 → 验证清单 → 风险**。
- 小修小补(改文案、调样式、修单点 bug)直接做,不需要方案文档。

后续演进见 [技术方案](../../docs/桌面应用与浏览器插件技术方案.md)。插件目录、构建产物和 pnpm workspace 已完成归位，桌面 macOS 与 Windows x64 主链路均已跑通；当前命令以根指南和本指南为准。

---

## 9. 外部依赖与边界

- **B 站接口**(无官方授权,可能变动):`api.bilibili.com/x/player/pagelist`、`/x/player/playurl`(`fnval=4048` 拿 DASH)、字幕接口。
- **CDN**:`*.bilivideo.com`、`*.mcdn.bilivideo.cn`、`*.hdslb.com`。
- **ffmpeg.wasm**:`@ffmpeg/ffmpeg@0.12.x`,core 在 `public/vendor/multi/`(多线程)与 `public/vendor/single/`(单线程),每个 wasm ~32MB。两目录**不入 Git 仓库**(根 `.gitignore` 按目录忽略),由 `pnpm install` 的 postinstall(`pnpm sync:ffmpeg-core`)从已锁定的 `@ffmpeg/core` / `@ffmpeg/core-mt` 依赖复制；`public/vendor/worker.js` 为手工修改文件,仍需跟踪且不会被同步脚本覆盖。
- 高画质下载依赖用户在 B 站**已登录**(请求带 `credentials: 'include'`);1080P+ 需大会员(B 站侧限制)。
