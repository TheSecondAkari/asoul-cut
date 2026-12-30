# 架构详解 ARCHITECTURE

> 配合根目录 [AGENTS.md](../AGENTS.md) 阅读。AGENTS.md 讲"怎么改、注意什么";本文讲"系统怎么组织、数据怎么流、为什么这么设计"。
> 文件链接相对本文件(`docs/`)。下文 `src/`、`public/`、`utils/` 和 `build/` 均相对 `apps/extension/`。浏览器行为仍需真实页面手测,不能把静态检查当作运行验证。

---

## 1. 总览

仓库包含一个 **Chrome Manifest V3 浏览器扩展**和 Tauri 2 桌面应用。插件在 B 站页面内使用 ffmpeg.wasm 完成下载与裁剪；桌面在 macOS 与 Windows x64 已跑通解析、H.264/AAC/FLAC/EC-3/SRT、Range 分块、原生 FFmpeg、任务恢复、输出预检和系统凭据，并已扩展到 H.264/HEVC/AV1 与 AAC/FLAC/EC-3 全组合，当前处于发布前实机验收阶段。两端都不依赖自有后端服务器。

插件位于 `apps/extension/`,桌面工程位于 `apps/desktop-tauri/`,仓库使用 pnpm workspace 和根锁文件。两端生成目录均归属各自应用且不提交。

四个独立运行上下文(对应 Webpack 四个 entry,见 [webpack.config.js](../apps/extension/webpack.config.js)):

```
┌─────────────────────────────────────────────────────────────┐
│ Content Script (注入 bilibili.com 视频页)   ← 核心,90% 逻辑在此 │
│   下载 UI + range 下载 + ffmpeg 合成 + 保存                      │
└───────────────┬─────────────────────────────────────────────┘
                │ chrome.runtime.sendMessage
┌───────────────▼─────────────────────────────────────────────┐
│ Background (service worker)                                   │
│   消息路由 / 动态注册 content script / DNR 规则开关             │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────┐   ┌──────────────────────────────┐
│ Options (设置页,全功能)   │   │ Popup (工具栏弹窗,精简设置)    │
└──────────────────────────┘   └──────────────────────────────┘
        ↑ 二者共用 components/ConfigForm 组件
```

---

## 2. 目录结构与职责

```
src/
├── pages/
│   ├── Background/                  # service worker 上下文
│   │   ├── index.js                 # 入口:onMessage 路由 + Start() 初始化
│   │   ├── bilibiliRequestV3.ts     # ★ DNR 规则:COOP/COEP 注入 + 下载代理
│   │   └── contentConfig.ts         # Live2D 动态注册/注销 + 历史动态注册 ID 自愈清理
│   │
│   ├── Content/modules/partdown/    # ★★★ 核心模块
│   │   ├── index.js                 # content script 真正入口 → import inject
│   │   ├── inject.tsx               # 注入 DOM、拉取视频信息、按流类型分发组件
│   │   ├── DownloadVideo.tsx        # ★ DASH 主路径:下载 + 合成全流程(~1840 行)
│   │   ├── DownloadVideoFlv.tsx     # FLV 旧路径
│   │   ├── config.tsx               # 主题配置 + 工具函数 + reloadPlugin
│   │   ├── hooks/                   # 自定义 hook(如字幕获取)
│   │   ├── components/              # 切片 UI 子组件(历史、字幕选择、提示等)
│   │   └── utils/
│   │       ├── detailed-fetch-blob.ts      # ★ range 分块下载核心
│   │       ├── detailed-fetch-blob-old.ts  # 旧版(死代码,待清理)
│   │       ├── ffmpeg.ts                    # ★ ffmpeg.wasm 加载器
│   │       ├── mp4Utils.ts                  # ★ DASH sidx 解析 → 字节范围
│   │       ├── common.ts                    # 保存(iframe 下载)、时间格式化等
│   │       ├── biliSubTitleToSrt.ts         # B 站字幕 → SRT
│   │       └── flvparser/                   # FLV 解析(配合 FLV 路径)
│   │
│   ├── Options/                     # 设置页入口
│   └── Popup/                       # 弹窗入口
│
├── components/                      # 跨入口共享 React 组件
│   ├── ConfigForm/                  # ★ 设置表单(Options/Popup 共用)
│   ├── CustomTheme/ PreviewTheme/   # 主题装扮相关
│   ├── Instruction.tsx              # 帮助文档 iframe(插件帮助 / 下载完整视频帮助,按 src 区分)
│   └── ...
│
├── models/LocalImgModel.ts          # 唯一的 unstated-next 容器(本地图库)
├── utils/                           # 全局工具(埋点 dataReport、样式 customStyle 等)
└── manifest/v3/manifest.json        # 只维护 Manifest V3
```

---

## 3. 核心数据流(DASH 主路径,逐步)

### 3.1 注入与视频信息获取 — [inject.tsx](../apps/extension/src/pages/Content/modules/partdown/inject.tsx)

1. content script 在 `bilibili.com/video/*` 与 `/festival/*` 页面 `document_idle` 时注入。
2. `inject()` 读 `chrome.storage.sync` 的 `enableDownload`,为 true 才挂载 React 应用到 `#handle-video-download`。
3. `InjectApp` 通过轮询 `location.href` 感知 SPA 路由变化(B 站是单页应用,切视频不刷新页面)。
4. 解析 URL 拿 `aid`/`bvid` 与分 P 号 `p`,依次调用:
   - `GET api.bilibili.com/x/player/pagelist` → 拿到分 P 列表与 `cid`
   - `GET api.bilibili.com/x/player/playurl?...&fnval=4048&fourk=1&qn=126` → 拿到 `dash` 流(或 `durl` FLV)
   - 请求都带 `credentials: 'include'`,**依赖用户在 B 站已登录**才能拿高画质。
5. 对 `dash` 做增强:把杜比(dolby)、Hi-Res(flac)音轨 unshift 进 `dash.audio`,打 `as_cut_audio_key` 标记。
6. 按流类型分发:有 `dash` → `<DownloadVideo>`;`format` 含 flv → `<DownloadVideoFlv>`。

### 3.2 区间选择与字节范围计算 — [DownloadVideo.tsx](../apps/extension/src/pages/Content/modules/partdown/DownloadVideo.tsx) + [mp4Utils.ts](../apps/extension/src/pages/Content/modules/partdown/utils/mp4Utils.ts)

- 用户选下载时间区间。DASH 的 m4s 是可按字节 range 请求的 fMP4。
- `mp4Utils.ts` 解析 DASH 的 `sidx`(segment index)box,得到关键帧偏移表与 `init` 段,把"时间区间"换算成"字节区间",这样只下需要的片段而非整条流。
- 多线程模式下,视频字节区间会被切成 `threadNum` 份并行下载(见 `avgNumRange`)。

### 3.3 分块下载 — [detailed-fetch-blob.ts](../apps/extension/src/pages/Content/modules/partdown/utils/detailed-fetch-blob.ts)

- 实际开始下载前，DASH 视频/音频、FLV、仅字幕和断点重连入口先经过 [useDownloadDisclaimer.tsx](../apps/extension/src/pages/Content/modules/partdown/hooks/useDownloadDisclaimer.tsx)。用浏览器 manifest 版本核对 `chrome.storage.local.downloadDisclaimerAcceptedVersion`：未确认当前版本时弹出同桌面端的软件声明，用户点击「已确认，继续下载」且保存成功后执行原操作；「暂不下载」放弃本次操作。确认条件仅判断插件版本；仅打开面板或预解析不弹窗，组件卸载时放弃等待中的操作。
- `DetailedFetchBlob`:对一个 URL + range 发 `fetch`,用 `res.body.getReader()` 流式读取。
- 关键实现:`pump()` 每读一块就 `this.buffer.push(new Blob([value]))`,`consume()` 在读完后 `new Blob(this.buffer)` 合并成完整 Blob。
- 提供 `onprogress`(进度/网速)、`abort`/`cancel`(暂停/取消)、`breakpointRetry`(断点续传)能力。
- 含 Firefox 旧版本兼容分支(`moz-chunked-arraybuffer`),但项目未适配 Firefox。
- **内存特征**:下载的数据全程驻留 JS 堆(`buffer` → 合并 Blob)。这是内存峰值的第一来源。

### 3.4 裁剪合成 — `encodeVideoMP4()` / `encodeVideoAAC()`(在 DownloadVideo.tsx)

1. 所有分块 `Promise.all` 完成后,得到 `fileContentBlob[]`。
2. 拼装:`new Blob([头部 init 段, ...各分块])` 得到完整的 video / audio Blob(见该文件 L428-442)。
3. `encodeVideoMP4`:
   - `initFFmpeg()` 加载 ffmpeg.wasm(单/多线程取决于 `enableSingleVersion`)。
   - `writeFile('inputV.m4s', fetchFile(video.fileBlob))`、`writeFile('inputA.m4s', ...)` → 数据写入 ffmpeg 的 **MEMFS**(再占一份内存)。
   - `exec([...])` 执行裁剪(`-ss`/`-t`)与合成(video+audio → mp4)。多 pass 时产出 `tempV.mp4` 等中间文件。
   - `readFile('output.mp4')` → `new Blob(...)` 读回成品(又一份内存)。
   - 每 pass 后 `deleteFile` 清理 MEMFS 中间产物(这步做得比较到位)。
4. 仅提取音频时走 `encodeVideoAAC`,输出 m4a。

### 3.5 保存 — [common.ts](../apps/extension/src/pages/Content/modules/partdown/utils/common.ts) `downFileToLocal`

- 用页面里一个隐藏 `<iframe id="as_cut-download-iframe">`,在其 document 内创建 `<a download>` 并 `click()` 触发浏览器保存对话框。
- **为什么用 iframe 而不是 `chrome.downloads`**:MV3 manifest 未申请 `downloads` 权限;且历史上为隔离下载行为。代码注释里也留了风险提示(未来 Chrome/Edge 可能限制 iframe 下载行为)。

> 后台仍保留 `biliDownloadProxyStart`(background 的 `download` 消息分支与 DNR 规则)以兼容升级过渡期仍驻留的旧 content script;新版插件内已无调用入口。

### 3.6 旁路:「下载完整视频」→ 只保留介绍文档

插件不再内置完整视频下载 UI。DASH 切片面板的整片入口、切片初始化失败兜底入口、FLV 面板「更多」菜单统一改为**新标签页打开飞书介绍文档**,由用户按文档使用桌面端等外部工具下载完整视频。

> 该介绍文档引导用户下载并使用**本仓库的桌面应用**(`apps/desktop-tauri`,Tauri 2)完成完整视频下载;插件侧只承担入口与说明,不包含完整下载实现。

| 文件                                                                                                       | 角色                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [components/Instruction.tsx](../apps/extension/src/components/Instruction.tsx)                             | 文档地址常量 `DOWNLOAD_WHOLE_INSTRUCTION_URL` + iframe 组件;Options 的 `download_whole` tab 仍内嵌同一文档(`instruction` tab 为插件帮助) |
| [partdown/DownloadVideo.tsx](../apps/extension/src/pages/Content/modules/partdown/DownloadVideo.tsx)       | 整片入口与初始化失败兜底:`window.open(DOWNLOAD_WHOLE_INSTRUCTION_URL, '_blank')`                                                         |
| [partdown/DownloadVideoFlv.tsx](../apps/extension/src/pages/Content/modules/partdown/DownloadVideoFlv.tsx) | FLV 面板「更多」菜单第一项改为「下载完整视频说明」,新标签页打开同一文档                                                                  |

---

## 4. background 的职责 — [index.js](../apps/extension/src/pages/Background/index.js)

`Start()` 启动时:

- `initContentScripts()`:① `cleanupUnknownContentScripts()` 自愈——注销不在白名单内的历史动态注册(如旧版整体注册的 id `content`),核心 `contentScript.bundle.js` 已改为 manifest 静态声明、不受影响;② 读 `enableLive2d`,对独立动态 ID `live2d` 做 register/unregister 对齐(见 [contentConfig.ts](../apps/extension/src/pages/Background/contentConfig.ts))。
- Live2D 保留模型、动作、固定提示与语音；GPT 自动回复、工具栏回复按钮和后台请求已移除，manifest 不再申请对应 AI 服务域名权限。
- `initCOIsolation()`:读 `enableCOIsolation`,决定是否启用 COOP/COEP 的 DNR 规则。
- `biliDownloadProxyStop()`:清掉可能残留的下载代理规则。

`onMessage` 路由的消息类型:
| type | 作用 |
|------|------|
| `reload` | `chrome.runtime.reload()` 重载扩展(配合 config.tsx 的"重新加载插件") |
| `open-setting-page` | 打开 options.html |
| `download` | 启动下载代理(`biliDownloadProxyStart`,改请求/响应头) |
| `video-jump` | 空实现(历史遗留) |

---

## 5. 关键技术决策与原因(Why)

> 这些"为什么"最容易随时间流失,也是 AI 最需要的上下文。

### 5.1 为什么核心逻辑放在 content script,而不是 background/offscreen

- 需要直接读 B 站页面登录态(cookie/`credentials`)、DOM(视频标题)、并在页面内渲染下载 UI。
- 历史演进自然落在 content script。**代价**:下载 + ffmpeg 都在页面内存里跑,大文件易触顶(见 [磁盘化与内存优化技术方案.md](./磁盘化与内存优化技术方案.md))。

### 5.2 为什么需要 COOP/COEP 且用 DNR 注入

- ffmpeg.wasm **多线程** core 依赖 `SharedArrayBuffer`,而 SAB 要求页面处于"跨源隔离(cross-origin isolated)"状态,即响应头带 `COOP: same-origin` + `COEP: require-corp`。
- B 站页面本身不发这些头,扩展也无法改自己注入页的"主文档响应头"于 manifest,**只能用 `declarativeNetRequest` 动态改响应头**(见 [bilibiliRequestV3.ts](../apps/extension/src/pages/Background/bilibiliRequestV3.ts) 规则 1-7)。
- 开启 COEP 后,页面内所有跨源子资源都要带 CORP/CORS,否则加载失败 → 因此规则里还要给 hdslb/api 等补 `Cross-Origin-Resource-Policy: cross-origin`。
- **副作用**:可能影响 B 站页面正常浏览(卡顿/资源加载失效),所以默认关闭(`enableCOIsolation=false`),并提供"单线程模式"作为不需要 SAB 的稳妥退路。

### 5.3 为什么提供单线程 / 多线程两套 ffmpeg core

- 多线程快,但依赖 SAB + 跨源隔离,环境不满足时报错(`SharedArrayBuffer is not defined` 等)。
- 单线程慢但稳、零环境要求。**默认单线程**(`enableSingleVersion=true`),把稳定性放在速度前面。

### 5.4 为什么 `public/vendor/worker.js` 要手工改

- `@ffmpeg/ffmpeg` 的 `classWorkerURL` 指向其 dist 内 worker,但其 import 路径在扩展打包/CSP 环境下无法直接用。需手动 copy 并改写 import(见 [ffmpeg.ts](../apps/extension/src/pages/Content/modules/partdown/utils/ffmpeg.ts) L48 注释)。**不能被 npm 包覆盖**。

### 5.5 为什么生产构建不混淆

- 试过 `javascript-obfuscator`:(a)会重命名导致 ffmpeg 某些方法失效,(b)商店审核不通过,(c)体积 +17MB。故 [build.js](../apps/extension/utils/build.js) 里 `encrypt=false`。

### 5.6 为什么用 iframe 下载而非 chrome.downloads

- 见 3.5。MV3 未申请 `downloads` 权限 + 历史隔离需求。

### 5.7 manifest 权限说明 — [manifest.json](../apps/extension/src/manifest/v3/manifest.json)

- `scripting`:动态注册/更新 content script。
- `storage` + `unlimitedStorage`:设置与较大数据(图库/历史)。
- `declarativeNetRequest` + `declarativeNetRequestWithHostAccess`:注入 COOP/COEP、下载代理改头。
- `host_permissions`:bilibili / hdslb / bilivideo / mcdn(下载 CDN)。
- `content_scripts` 静态声明核心 `contentScript.bundle.js`;Live2D 走 `chrome.scripting` 动态注册(ID `live2d`,见 4.background 与 [contentConfig.ts](../apps/extension/src/pages/Background/contentConfig.ts))。
- CSP `script-src 'self'` → 扩展页面禁止外链脚本,这也是 ffmpeg 资源必须本地化(`public/vendor/`)的原因之一。

---

## 6. 构建与产物 — [webpack.config.js](../apps/extension/webpack.config.js) / [utils/build.js](../apps/extension/utils/build.js)

- 只构建 Manifest V3:固定使用 `src/manifest/v3/manifest.json`,开发和生产均输出到 `apps/extension/build/asoul-video-cut-v3/`,拷贝 icon-34/icon-128。
- manifest 的 `description`/`version` 在构建时由插件 `package.json` 提供默认值,源 manifest 的同名字段优先(CopyWebpackPlugin transform)。
- 静态资源:`public/`(含 vendor wasm、live2d、主题图)整体拷贝;`使用阅读注意事项.txt` 一并打包。
- `ffmpeg-core.wasm` ~32MB × 2(多/单线程),**不入 Git 仓库**;由 `pnpm install` 的 postinstall(`pnpm sync:ffmpeg-core`)从锁定的 `@ffmpeg/core` / `@ffmpeg/core-mt` 依赖同步到 `public/vendor/multi/` 与 `public/vendor/single/`(根 `.gitignore` 按目录忽略),`public/vendor/worker.js` 为手工维护文件。
- 开发:`utils/webserver.js`(`pnpm dev:extension`),热更新不含 background/contentScript。
- 构建显式以插件目录为 Webpack context,从根运行 `pnpm build:extension`;编译错误返回非零。`pnpm check:extension` 检查类型、manifest 和拷贝资源。

---

## 7. 桌面工程（Tauri 2）

`apps/desktop-tauri` 使用 Tauri 2 + React 17 + TypeScript + Vite，Rust 1.98.1。
Node 只运行 pnpm 与 Vite；桌面包由系统 WebView2/WKWebView、Rust 原生后端与
前端资源组成，除 ffmpeg sidecar 外不携带其他运行时。

本节记录当前代码。[统一待下载任务交互重构](./桌面端统一待下载任务交互重构方案.md) 与 [主题重构](./桌面端视觉与主题设计方案.md) 已正式接入：设置统一质量偏好，先补齐轨道再创建可编辑草稿，正常回退只显示实际选项，显式开始后才进入执行队列。

共享 Rust 内核迁移进行中（[任务与进度](./桌面端内核下沉与CLI迁移进度.md)）：`src-tauri/core` 的 `asoul-cut-core` crate 不依赖 Tauri，承接认证/扫码、B 站解析/门控、下载检查点、导出、计划/关键帧预览、批量选轨、配方恢复及 GUI 建卡/历史/队列规则。GUI 通过 `src-tauri/src/{bilibili,export,tasks}.rs` 的窄 IPC 调用；前端 services 适配结果与进度。独立 `src-tauri/cli` crate 直接调用同一内核，处理终端参数、二维码、同步 JSON/NDJSON 与 Ctrl+C；无 Tauri/JS/WebView 依赖。旧 TS CLI、隐藏入口、console launcher 与 CLI 写卡 IPC 已删除，GUI 只查询/受控删除 CLI 卡片。原生 CLI 已在 Windows 真实账号完成整段、切片、附带字幕、配方批量、强杀与 Ctrl+C 续传（2026-10-24），GUI 经 Tauri IPC 走同一执行器的切片与字幕用例同日通过；O 矩阵其余分支、system FFmpeg、GUI 其余用例、正式包与 macOS 待验。

GUI 历史的任务和草稿从一次 KV 读取恢复，读取失败或顶层 JSON 损坏时禁止保存/调度并提供重试。CLI 同任务执行使用固定 `.guard` 文件上的 OS 独占锁，原生状态持有句柄到终态或进程退出；写卡与删除遵守同一排他权，释放只能关闭当前进程持有的句柄。心跳继续用于显示，旧 `.lock` 元数据按 30 秒规则兼容。该标准库 API 要求 Cargo 最低 Rust 1.89，实际工具链仍为 1.98.1。

导出空间预检先复用长度/切片头探测得到真实下载字节，按分块、合并输入及各媒体 pass 保留文件的峰值计算工作盘需求，再减去当前配方与资源长度匹配且可复用的分块/合并输入占用。跨卷输出盘单独计算成品需求，原恢复分块仍保留。探测产物（分块与响应头）用完立即清理。

```text
src/ui/App.tsx
    ├── workspace/VideoWorkspace   # 添加窗口、基础信息（含批量面板）
    ├── tasks/TaskCenter、drafts/   # 草稿编辑/显式开始、执行与历史
    ├── settings/SettingsView      # 全局质量偏好、下载与临时目录、更新检查
    ├── themes/ThemesView          # 外观、命名主题与应用内图片
    └── hooks/useDownloadTasks     # 进程内串行队列
             ↓
src/services（auth/bilibili/tasks/export/media/settings/themes/updates 分域）
             ↓
src/platform（窄能力契约）+ platform/tauri（SDK、IPC、事件生命周期）
             ↓
src-tauri Rust：IPC/平台初始化/GUI 事件与 window
             ↓
src-tauri/core：HTTP、授权/原子写/流式传输、ffmpeg 受控进程、
               credentials、storage、jobs、CLI 卡片与纯算法（无 Tauri）
```

- `ui` 只做交互展示，不直接导入 `@tauri-apps/api`（仅 `platform/tauri` 与引导允许）；维护扫码登录、分 P/轨道选择、导出前摘要、暂停/继续、取消删除和结果。
- `core/bilibili/auth` 生成二维码、轮询与校验会话，凭据仅在 Rust 内存及系统凭据库（macOS Keychain、Windows Credential Manager，独立 service/target）；前端仅缓存用户摘要。Cookie 不写普通文件、不向媒体 CDN 发送，离线退出幂等删除凭据。
- bilibili service 先解析 `VideoInfo`，再按所选 `cid` 请求 `playurl`。轨道列表只来自响应中真实存在的 H.264/HEVC/AV1 与 AAC/FLAC/EC-3，并结合 `support_formats` 展示权限标签；同一清晰度的不同视频编码分别保留，不把仅声明但未下发的画质当作可用。
- `core/bilibili/normalize` 在 view 归一化前识别 `redirect_url` 指向 B 站官方 `/bangumi/play/` 的 PGC 节目，返回 `UNSUPPORTED_COPYRIGHT_VIDEO` 并提示「这是 B 站官方的版权视频，不支持解析。」；不跟随跳转、不请求轨道。GUI 与原生 CLI 共用此判断，合集预览携带该标识时不生成可用预览；普通转载的 `copyright=2`、下载权限关闭和 UP 主名称均不作为拦截依据。
- 合集通过 `videoCollection` 规范化 view 的章节/视频目录，不完整时分页补齐；每个 BV 的 P 以 view 为准。`batchDownload` 按分辨率上限、SDR 档位和编码/音频偏好匹配，直接显示最终真实选项；`batchOutput` 生成平台路径。默认当前 P，本轮结束统一保存成功草稿；草稿支持完整/切片视频、音频和独立字幕。
- `core/bilibili` 的进程内串行门控在每次请求真正结束后至少等待 1000ms；认证、分页、批量刷新与弹幕共用，排队/在途可取消。网络错误有限退避重试，风控/Retry-After 暂停；媒体分块不受门控。前端通过内核错误码识别暂停原因。
- 弹幕可独立按完整分 P 或时间片段导出（`outputKind=danmaku`，CLI `--kind danmaku`）。草稿准备、配方恢复只读取视频/分 P 元数据，不依赖播放轨道、字幕和 FFmpeg。`core/export/danmaku.rs` 复用实时弹幕算法，XML + ASS 共用 basename 成对发布，失败/取消回滚本次文件；主路径为 XML，结果另带双文件路径。空弹幕使独立任务失败；媒体的附带弹幕仍按伴随警告处理。
- `downloadDrafts` 保存无 URL 候选、手动配置和偏好快照；显式开始按列表顺序校验并刷新精确轨道，转为排队后才开放调度。未完成记录不截断，完成历史最多 100 条；普通失败继续，磁盘不足与元数据风控暂停队列。DEV 回归保留直接入队接口。
- 开发回归面板包含 16 条用例：三类媒体样本各四条，独立字幕和弹幕各有完整/27–95 秒切片两条。字幕与弹幕用例共享现有三个样本；弹幕建卡只解析分 P 元数据。清理弹幕回归任务时先校验双文件归属，再删除 XML + ASS，生产构建移除整个 DEV 面板。
- 用户必须显式选择视频和音频轨道；切片与完整视频均允许任意已支持视频/音频组合。UI 将分 P、范围、产物、完整轨道身份、文件名和目录冻结为任务输入，执行器不静默改选。
- exportPlanner 与 clipBoundaries 是异步原生适配；`core/algorithms/planner` 校验计划，`core/export/preview` 下载/解析索引并收尾临时目录。执行时 `core/export::run` 重新读取当前轨道 sidx 并校验时间节点，前端冻结字节范围不作为执行证据。分块布局、CDN 候选、检查点、预检、媒体处理与发布已归内核；纯字幕不解析 FFmpeg，媒体工具在下载前验证来源与能力。
- useDownloadTasks 只持有展示快照和操作控制器，`core/tasks/gui` 负责建卡、配方校验、历史保留/中断恢复、下一任务与失败暂停规则，`core/tasks::restore` 按清晰度 ID 加完整轨道键精确重新解析。任一暂停任务阻塞后续队列，普通失败继续；继续和重试刷新签名 URL。持久化仍为私有 KV（任务 `download-tasks-v6`、设置 `desktop-settings-v2`），内容不含 Cookie 或会过期的媒体 URL。固定 `<id>.export.guard` 位于工作区外，导出与 GUI 清理持同一 OS 锁，强退后由 OS 释放。长任务经 `reserve_job`/`cancel_job` 预约与取消，取消等待文件写入与进程结束才返回。
- 任务模型将范围（切片/完整）与产物（视频/音频/字幕）分开；一个任务只对应一个最终文件。封面、BV、UP 主、原视频地址、分 P、轨道和时间信息只用于解析界面、任务卡片和历史回溯。
- Rust http 层负责网络读取与写盘：策略校验 HTTPS/B 站域名与响应（`206`、`Content-Range`、资源总长度），媒体按 128 MiB 最小、512 MiB 目标、1 GiB 最大、最多 128 块自适应规划，256 MiB 起轨道内最多 4 路并发，Range 有限重试。检查点保存轨道指纹、资源总长度、总 Range、显式分块布局和完成序号；合法未完成块从已落盘连续前缀后的绝对 Range 下载并流式追加，续传证据只落盘 Content-Range/Content-Length。固定 reqwest 0.13.5 native-tls（macOS Security.framework、Windows Schannel，遵循系统代理），不关闭 TLS 校验。
- files 层只允许应用数据/缓存、开发 `.tmp`、Windows 便携 cache 与系统选择器授权目录，始终比较 canonical 路径；默认输出为 Downloads 下 `A-SOUL Cut`。小文件 IPC 限 16 MiB，大文件走流式传输。成品发布走原子写与不覆盖移动。
- taskWorkspace 解析工作目录：Windows dev 固定 `apps/desktop-tauri/.tmp/cache/tasks/<taskId>`，release 默认便携布局 `<程序目录>\cache\tasks\<taskId>`（Program Files 等不可写位置与 UNC 自动回退系统 cache 下的 `com.asoulcut.desktop.tauri/tasks`），macOS 固定系统 Caches 下的同名目录；自定义临时基目录时仍保留应用命名空间。成功任务永久删除工作目录，失败/暂停保留检查点；取消在执行链退出后删除工作区和记录。
- portableRootMigration 在 Windows release 启动时检测绿色包整目录移动：命中旧前缀的未完成任务按用户选择把冻结根前缀改写为新位置（跟随续传）或删除残留工作目录（放弃重下）；检测与决策完成前任务历史不加载、队列不启动，勾选自动跟随之后静默处理。macOS 不参与。
- media 层：FFmpeg argv 与进程树已迁入共享库 `core/src/media`，GUI 由 Tauri 适配层提供固定 vendor/随包路径与 SHA256；不经 shell，Windows 挂起进程先挂 Job Object 再恢复、macOS 用进程组，取消时整棵进程树终止。内核另提供 CLI 所需显式 system 来源（`--ffmpeg-source`），拒绝脚本包装器与静默回退；禁止通用命令执行 IPC。ffprobe 仅开发态使用，不进包。
- macOS 分发目录只放 `.app`，包内自包含原生 CLI（`Contents/MacOS/asoul-cut-cli`）和 FFmpeg，不提供包外 wrapper/skills，支持单独移动 `.app` 到 Applications。PATH 链接直接指向包内 CLI，CLI 解析符号链接后定位 FFmpeg；移动应用后重配入口并重新导出写旧绝对路径的 skill。Windows 保持 GUI/CLI/tools 同目录绿色包布局，不分发 skills 模板文件夹。
- AI skill 源码母版维护于 `apps/desktop-tauri/skills/asoul-cut-cli`，由 `core/src/skills.rs` 编译期内嵌。GUI 与 CLI 共用 ZIP 生成，替换应用/CLI 版本和当前 CLI 绝对路径，保留 `SKILL.md`、`references/` 与 `examples/` 相对引用。设置页只显示版本/入口与导出，不扫描、安装、更新或删除外部 Agent 的副本；GUI 经授权文件 IPC 写入用户选择的目录，CLI `skill export --output <ZIP> [--json]` 在加载业务环境前执行，无需登录、声明或 FFmpeg，父目录须存在且不覆盖已有 ZIP。Agent 核对版本后可导出匹配说明，副本更新和重新加载遵循宿主与用户授权。
- 切片不限制前 120 秒或最长 30 秒；视频按所选 H.264/HEVC/AV1 轨道的 sidx 节点选点并向前保留最多 3 段，音频独立计算 Range。完整与切片视频将所选视频轨道和 AAC/FLAC/EC-3 音轨 stream-copy 到 MP4；纯音频输出 M4A/FLAC（杜比 EC-3 以 mp4 封装），字幕输出 SRT。完整分 P 合流先读两条轨道文件头里的 sidx 起点：音频更早时按差值在音频输入上裁掉前置部分，两轨都从 0 开始；视频更早或起点不可判定时用 `-copyts` 保留源时间轴。缺这一步时 FFmpeg 会按输入各自归零，把起点差抹平成整体音画偏移。纯画面导出无对齐对象，仍从 0 开始。固定版本 FFmpeg 按平台随包（根 `vendor/ffmpeg` 入库、打包时校验哈希并编入 `ASOUL_FFMPEG_SHA256`，生产态从 resource 目录解析），新增组合仍需双平台真实 B 站轨道实机验收。
- 窗口：Windows 启动时三选一（custom 自绘 / compat / native，见 [apps/desktop-tauri/AGENTS.md](../apps/desktop-tauri/AGENTS.md)），macOS 始终原生标题栏；ready-show 时序消除启动闪烁，窗口状态只恢复尺寸/位置/最大化。

---

## 8. 术语表

| 术语                       | 含义                                                                              |
| -------------------------- | --------------------------------------------------------------------------------- |
| **DASH**                   | B 站主流视频封装,音视频分离的 fMP4 流(.m4s),可按字节 range 请求,本插件主路径      |
| **m4s**                    | DASH 的分段文件(init 段 + media 段)                                               |
| **FLV**                    | B 站旧封装,音视频合一,走 `DownloadVideoFlv` 旧路径                                |
| **sidx**                   | fMP4 的 segment index box,记录各片段时间/字节偏移,用于把时间区间换算成字节区间    |
| **init 段 / fileHeadBlob** | fMP4 的初始化头部,必须拼在分段数据前才能被 ffmpeg 正确解析                        |
| **ffmpeg.wasm**            | 浏览器端 WebAssembly 版 ffmpeg(`@ffmpeg/ffmpeg`),用于裁剪/合成                    |
| **MEMFS**                  | ffmpeg.wasm 默认的内存虚拟文件系统;`writeFile`/`readFile` 都在内存中              |
| **COOP/COEP**              | Cross-Origin-Opener/Embedder-Policy,启用 SharedArrayBuffer 所需的跨源隔离响应头   |
| **SAB**                    | SharedArrayBuffer,ffmpeg 多线程所需                                               |
| **DNR**                    | declarativeNetRequest,MV3 声明式改请求/响应头的 API                               |
| **qn / fnval**             | B 站 playurl 接口参数:qn=画质代码,fnval=流格式位标志(4048 取 DASH+杜比+Hi-Res 等) |
| **aid / bvid / cid**       | B 站视频标识:av 号 / BV 号 / 分 P 的内容 id                                       |

---

## 9. 已知约束与风险

- **依赖 B 站非公开接口**:接口字段/风控变化会直接导致下载失效。
- **内存峰值**:大文件/长切片可能 OOM,详见 [磁盘化与内存优化技术方案.md](./磁盘化与内存优化技术方案.md)。
- **iframe 下载**可能被未来浏览器策略限制(代码注释已预警)。
- **仅 Chromium(Chrome/Edge)适配**,Firefox/Safari 未支持。
- **自动检查覆盖有限**：桌面 `pnpm check:desktop` 覆盖类型/Vite、cargo check/clippy、分层与 IPC 对账、DEV 消除；受控 HTTP 与样本内核有 Rust 单测，但都不能代替真实 B 站页面与双平台原生回归。
- **桌面跨平台剩余项**：核心闭环已验证；剩余为发布前实机验收（Windows 10 compat 路径、长路径/UNC/外置卷、完整 release、干净机器信任流程）与 GB/限速/断网/跨签名压测。
- **打包必须在原生主机**：Tauri 无法单机交叉出双平台包（Windows x64 与 macOS universal 各自构建）；打包链为 `tooling/scripts/tauri/package.cjs`（校验 vendor → 签嵌套 FFmpeg → tauri build → 装配绿色目录/zip → 回读核验），双平台 CI 与发布流程见 [桌面端版本更新检查方案](./桌面端版本更新检查方案.md)。校验 DEV 代码消除，项目开发缓存和回归输出不进入 release。
- **发布验收后置**：GB、限速、断网、跨签名有效期与绿色包覆盖升级在正式发布前统一执行；免费分发不做代码签名/公证，用户首次运行手动信任（SmartScreen/Gatekeeper），发布页附 zip SHA256。
- **2026-10 下载链路评审遗留待优化**（评审全文见 [桌面端 GUI 与 CLI 下载运行逻辑评估](./桌面端GUI与CLI下载运行逻辑评估.md)；五项 P1：陈旧锁竞态、抢锁失败者写卡/释放、写队列错误恢复、读历史失败空快照、空间峰值已修）：① CLI 抢锁成功后未重读终态，迟到恢复者可能重放已完成任务；② Windows 便携迁移只改写外层 workspaceRoot，recipe 根仍旧会剔除暂停任务配方；③ 封面图片排队占满 slot 后取消不能唤醒等待；④ Rust 文件 copy 取消未等输入侧后台读取收尾，慢盘可能阻塞后续清理；⑤ 反复暂停续传时 `.tail` 不复用，重复下载尾部；⑥ 批量开始逐项两轮 V/P（+S/I）请求且全批准备完才执行，首项等待长（100 项理论下限约 199 秒），拟做会话级短期元数据复用而非长期缓存；⑦ 任一 paused 阻塞全队列属既定方案，先补"队列因某任务暂停"提示，将来再区分任务级/队列级暂停；⑧ CLI 卡片写仍为全量串行，计划合并为最多一个在途写 + 一个最新待写态。另：新 guard 锁协议的 Windows 真实 CLI 端到端与大文件磁盘峰值实测并入发布前验收。
