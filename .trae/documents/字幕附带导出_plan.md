# 视频/音频导出附带字幕与弹幕 实施计划

## 仓库调研结论

### 现状链路

- 单视频与合集批量都经 [BatchDownloadPanel](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/batch/BatchDownloadPanel/index.tsx) 逐个 `resolvePlayablePart` → `createDownloadDraft` 生成草稿（[downloadDrafts.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/downloadDrafts.ts)）。
- 草稿开始时 `prepareDraftInput` → `createExportPlan`（[exportPlanner.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportPlanner.ts)）冻结计划；`createDownloadTask` 生成 recipe v3（[downloadTasks.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/downloadTasks.ts)）。
- 执行统一在 [exportClip.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportClip.ts) 的 `exportDownloadTask`；其中字幕分支（L516-577）已具备完整的「下载字幕 JSON → parseSubtitleDocument → clipSubtitleCues → subtitlesToSrt → publishOutput」工具链，[subtitle.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/media/subtitle.ts) 的裁剪直接使用传入 range。
- 关键帧吸附只存在于视频：planner 内 `range` 对切片视频是吸附后区间（L108-122 强制校验），切片音频是用户输入时间（无吸附）。**附带字幕/弹幕裁剪直接复用 `plan.range` 即可同时满足三种语义**：完整→全量；切片视频→吸附后区间；切片音频→输入时间。
- 当前字幕解析的调用均 `includeSubtitles: false`（批量面板 L291）/按模式判断（[refreshDraft](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/downloadDrafts.ts#L208-L214)、[taskRecovery](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/taskRecovery.ts#L31-L35)、CLI [taskBuilder.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/taskBuilder.ts#L278)）。
- 设置模型在 [settings.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/settings/settings.ts)，设置 UI 在 [SettingsView.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/settings/SettingsView.tsx) 下载偏好 fieldset。完成卡片结果展示在 [TaskRow.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/tasks/TaskRow.tsx#L123-L127)。
- **弹幕在仓库中零实现**：插件与桌面端均无弹幕 API、protobuf 解析或 xml/ass 导出，需从零新增；无第三方 protobuf/ASS 依赖，手写最小 protobuf 解码器与轻量排版器（均为纯逻辑）。
- **CLI 链路**：`parse.ts` 手写 argv → `taskBuilder.prepareCliTask` 重新解析并 `createExportPlan` → 同一个 `exportDownloadTask`（[export.ts L325-339](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/commands/export.ts#L325-L339)）。recipe schema 在 [schema.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/schema.ts)，任务卡片 `run.complete(result)` 原样存 `ExportResult`，最终 stdout 输出 `{ v: 1, results: outcomes }`。因此执行编排只需做一次，CLI 侧仅加参数/配方透传与结果展示。
- 元数据请求经 `metadataRequests` 串行门控（≥1s 间隔，412/429 熔断），TS 侧 `fetchApiText` 只收文本且有域名白名单；Rust 侧 [http/mod.rs](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src-tauri/src/http/mod.rs) 的 `fetch_text` 对非 UTF-8 直接报错，弹幕 protobuf 是二进制，需新增 `fetch_bytes` 命令（IPC 门禁 [check.cjs](file:///d:/myProject/asoul-cut/tooling/scripts/tauri/check.cjs#L122) 从 lib.rs `generate_handler!` 自动比对，注册即过）。
- 草稿内嵌在任务存储 `download-tasks-v6`，读取处 3 次 `isDownloadDraft` 过滤；新增字段必须容忍旧数据缺失（读入归一化补默认），不得让存量草稿消失。

### 设计原则（用户已确认的边界）

1. **不生成独立任务记录**：字幕/弹幕是视频/音频主任务成功后的尾部附带动作，任务列表不新增条目；
2. 时间语义：完整→全量；切片视频→跟随关键帧吸附后区间；切片音频→跟随音频输入时间；
3. 主产物成功、附带产物失败：任务仍完成，仅在完成卡片/CLI 结果提示原因（warning），不触发任务失败；
4. **CLI 与 GUI 同时支持**；CLI 默认不附带，仅显式 `--with-*` 或 recipe 字段开启，不读取 GUI 的附带默认设置（保证命令行确定性）；
5. 仅 video/audio 主产物支持附带；`-k subtitle`（字幕独立导出）不叠加附带项；
6. **弹幕同时输出 XML 与 ASS 两个同名文件**；默认只取当前弹幕池，**历史弹幕为可选项**（GUI 勾选/设置、CLI flag），因其请求量大、明显更慢。

## 弹幕方案决策

### 数据来源

- 当前弹幕：`x/v2/dm/web/seg.so?type=1&oid={cid}&segment_index={n}`，每段 6 分钟，响应 protobuf `DmSegMobileReply`；带登录 cookie 与视频页 referer，经元数据门控串行请求。段数 = `ceil(part.durationSeconds / 360)`。
- 历史弹幕：先请求 `x/v2/dm/web/index.so?oid={cid}&type=1`（同一 protobuf 体系），解析其 `history` 月份列表（field 13，每条含月份 date 与弹幕数 count），逐月请求 `x/v2/dm/web/history/seg.so?type=1&oid={cid}&date={yyyy-MM}`；与当前弹幕按 idStr/id 去重合并。
- wbi 签名：先用真机（登录态）核对——现网 `player/wbi/v2` 本仓库就是无签名调用，history 接口可能同样放行；**仅当真实响应要求风控签名时**才新增 [services/bilibili/wbi.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/wbi.ts)（nav 取 img/sub key、内存缓存、w_rid；MD5 随该文件内置最小纯实现，不引依赖）。不需要则不建。
- 请求总量上限 200 个（当前分段+历史月份合计），超出记 warning 截断（按时间从近到远保留，历史先停）；逐段进度经 onProgress 上报（如「获取弹幕 12/30」）。
- protobuf 只解所需字段，未知字段一律跳过（前向兼容）：
  - seg 回复：顶层 field 1=repeated elem；elem 内 2=progress(ms)、3=mode、4=fontsize、5=color、6=midHash、7=content、8=ctime、11=pool、12=idStr；
  - index 回复：field 13=repeated history；条目 1=date（yyyyMM 整数）、4=count。
- mode 处理：1-3 滚动、4 底部、5 顶部、6 逆向滚动（按滚动处理）；7/8/9（高级/代码/BAS，时间内嵌无法平移/排版）丢弃。

### 输出 XML

- B 站兼容 XML（`<?xml ...><i><d p="时间,模式,字号,颜色,时间戳,池,midHash,id">正文</d></i>`，与 comment.bilibili.com 导出一致，可被 danmu2ass 等第三方工具读取）；无法取得的 chatid 等文件头字段写 0 占位；正文 XML 转义。

### 输出 ASS（自研轻量排版器）

- 新增 [services/media/danmakuAss.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/media/danmakuAss.ts)，纯函数 `danmakuToAss(items, clipRange?): string`：
  - 画布固定 `PlayResX=852 PlayResY=480`（16:9 基准，播放器自动缩放，与视频实际分辨率无关——音频导出同样适用）；
  - B 站字号（默认 25，基准 682 宽画布）按 `852/682≈1.25` 缩放；行高取字号 1.15 倍；文字宽度估算：全角字符 1em、半角 0.5em；
  - 滚动弹幕统一移动时长 8s，顶/底停留 5s；按行泳道做碰撞检测（滚动泳道记录离开时间，顶/底分别从上下占用），无空闲泳道则丢弃该条（与主流转换器一致）；
  - 滚动用 `{\move(x1,y,x2,y,t1,t2)}`，顶/底用 `\an8`/`\an2` + `\pos`；颜色 B 站 0xRRGGBB → ASS `&HAABBGGRR`；时间 `H:MM:SS.cc`；花括号/换行做 ASS 转义；
  - **切片先按 range 过滤并整体减去 start，再排版**，保证时间轴从 0 开始、泳道不被片外弹幕占用。
- 精度取舍：文字宽度为估算值，极端密集弹幕可能轻微重叠；属可接受的工程取舍，不引入字体测量原生依赖。

### 「有无弹幕」提示

- view 接口本身返回 `stat.danmaku`（全视频汇总数，非分 P），解析后存入模型，仅用于勾选框禁用/置灰；真实可用性仍以执行结果为准（无弹幕/被关时 warning，不失败）。

## 字幕来源识别

- player/wbi/v2 字幕条目补充读取 `subtitle_type`（1=CC 用户字幕，3=AI 字幕）与 `ai_type`（0=AI 转写，1=AI 翻译）。
- 映射 `sourceKind`：`1→user`；`3 + ai_type=1 → ai-translate`；`3 其他 → ai-transcribe`；字段缺失时以 URL 域名 `aisubtitle.hdslb.com` 兜底判 AI；都不满足为 `unknown`，不硬猜。
- 实施时先用真实视频响应核对字段；最差降级为 unknown，不影响导出。

## 改动文件与模块

### 数据模型与归一化

- [types.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/types.ts)：
  - `ViewData` 加 `stat?: { danmaku?: number }`；`VideoInfo` 加 `danmakuCount?: number`；
  - `PlayerData` 字幕条目加 `subtitle_type?: number`、`ai_type?: number`；
  - `BilibiliSubtitle` 加 `sourceKind: 'user' | 'ai-transcribe' | 'ai-translate' | 'unknown'`。
- [normalize.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/normalize.ts)：
  - `normalizeVideoInfo` 映射 `danmakuCount`（非负整数，缺失为 undefined）；
  - 字幕映射处计算 sourceKind；`catalogPlayable` 重建字幕时补 `sourceKind: 'unknown'`。

### 原生网络：fetch_bytes

- [http/mod.rs](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src-tauri/src/http/mod.rs)：仿 `fetch_text` 新增 `fetch_bytes`——同样的域名白名单、cookie、referer、16 MiB 上限、任务取消；返回 `{ httpStatus, bodyBase64, responseHeaders, retryAfterMs }`（base64 避免 IPC 把字节序列化成数字数组）；在 lib.rs `generate_handler!` 注册。
- [platform/download.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/platform/download.ts)：加 `fetchApiBytes({ url, cookieHeader, referer, signal })`（白名单 `api.bilibili.com`，非 200 抛 `HttpRequestError`）并内置 base64→Uint8Array 解码。

### 弹幕服务（新模块）

- 新增 [services/media/danmaku.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/media/danmaku.ts)：
  - protobuf 最小解码器（seg elem + index history）；
  - `fetchDanmaku({ cid, durationSeconds, includeHistory, referer, signal, onProgress })`：当前分段 + 可选历史月份，门控内串行请求（412/429 熔断、5xx 重试 2 次），按 id 去重；200 请求上限与截断 warning；
  - `danmakuToXml(items, clipRange?)`；
  - mode/时间过滤的纯函数与 ASS 模块共用。
- 新增 [services/media/danmakuAss.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/media/danmakuAss.ts)：上节所述 ASS 排版生成。
- （按需）[services/bilibili/wbi.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/bilibili/wbi.ts)：仅真机验证 history 接口强制签名时实现。

### 设置（批量全局默认）

- [settings.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/settings/settings.ts)：
  - `SubtitleLanguagePref = 'auto' | 'zh' | 'en' | 'ja' | 'original'`；
  - `DesktopSettings` 加
    `exportCompanions: { subtitle: { enabled: boolean; language: SubtitleLanguagePref }; danmaku: { enabled: boolean; history: boolean } }`；
  - loadSettings 归一化，默认 `{ subtitle: { enabled: false, language: 'auto' }, danmaku: { enabled: false, history: false } }`，defaultSettings 同步；
  - App 设置读写处透传（App.tsx 及其保存逻辑）。

### 共享字幕选择纯函数

- 新增 [services/export/companionSubtitle.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/companionSubtitle.ts)：
  - `pickCompanionSubtitle(subtitles, pref)`：language 前缀匹配；`auto` = user 中文 → AI 中文 → 原声（非 zh 的第一个 user/ai）→ 第一个可用；`original` = 第一个非中文，兜底同 auto；匹配不到返回 undefined；GUI 与 CLI 共用。

### 草稿

- [downloadDrafts.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/downloadDrafts.ts)：
  - `DownloadDraft` 加 `attachSubtitle: boolean`、`attachSubtitleId: string`、`attachDanmaku: boolean`、`attachDanmakuHistory: boolean`；
  - `DraftCatalog` 加 `danmakuCount?: number`；字幕条目带 `sourceKind`；
  - `createDownloadDraft`：新字段默认 false/空；
  - 新增 `applyCompanionDefaults(draft, settings.exportCompanions)`：字幕按 picker 勾选（无匹配保持不勾选），弹幕 enabled/history 置位；
  - `refreshDraft` 的 `includeSubtitles` 改为 `true`；
  - `prepareDraftInput`：按 attachSubtitleId 在 fresh playable 找字幕（找不到静默不带），与 `companionDanmaku: { history: attachDanmakuHistory }` 一起传入 createExportPlan；
  - 新增 `normalizeStoredDraft(record)` 在 3 处读入点给新字段补默认；`isDownloadDraft` 对新字段「存在时校验、缺失放行」；`draftError` 不因附带项阻塞。
- [BatchDownloadPanel](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/batch/BatchDownloadPanel/index.tsx)：`includeSubtitles` 改 `true`；draft 创建后 `applyCompanionDefaults` 再落库。

### 导出计划与配方

- [exportPlanner.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportPlanner.ts)：
  - `ExportPlanInput` 加 `companionSubtitle?: BilibiliSubtitle`、`companionDanmaku?: { history: boolean }`；
  - `ExportPlan` 加 `companionSubtitle?: { id; language; label; sourceKind }`（无 URL 安全摘要）、`companionDanmaku?: { history: boolean }`（cid 已在 selection.part.cid）。
- [downloadTasks.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/downloadTasks.ts)：
  - recipe 加**可选** `companionSubtitle?: { id?: string; language?: string }`、`companionDanmaku?: { history?: boolean }`（version 保持 3，校验不强制）；`createDownloadTask` 从 plan 写入。
- [taskRecovery.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/tasks/taskRecovery.ts)：
  - `includeSubtitles` 改为 `recipe.outputKind === 'subtitle' || Boolean(recipe.companionSubtitle)`；
  - 附带字幕按 id→language 找，找不到静默；弹幕透传 `{ history }`。

### 执行编排（核心附带动作）

- [exportClip.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/export/exportClip.ts)：
  - `ExportResult` 加 `subtitlePath?`、`subtitleLabel?`、`danmakuXmlPath?`、`danmakuAssPath?`、`companionWarnings?: string[]`；
  - 视频/音频分支主产物 publishOutput 成功且 `completed = true` 之后、return 之前，顺序执行三个附带动作，各自独立 try/catch：
    - `publishCompanionSubtitle`：downloadFile 字幕 JSON（10 MiB）→ parse/clip（range 用 `plan.range`，full 传 undefined）→ SRT → `getDestinationPath(dir, name, 'srt')` → publish；
    - `publishCompanionDanmaku`：`fetchDanmaku`（cid/时长取 plan.selection.part，history 取 plan.companionDanmaku.history）→ `danmakuToXml` 与 `danmakuToAss`（均传 plan.range）→ 临时 `danmaku.xml`/`danmaku.ass` → `getDestinationPath(..., 'xml' | 'ass')` → 分别 publish；
  - 异常不抛：abort 删除已生成附带文件并记「附带字幕/弹幕未完成」；其他异常记带原因 warning（如「弹幕读取失败，可能已关闭或被限制」「历史弹幕较多，已截断」）；
  - 附带阶段不改 completed、不 assertNotAborted；工作目录清理沿用 completed 分支。

### GUI

- [DraftTrackOptions.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/drafts/DraftTrackOptions.tsx)（`outputKind !== 'subtitle'`）：
  - 字幕行：checkbox「同时导出字幕」；无字幕禁用并旁注；勾选后语言 select（`${label} · ${用户上传/AI 转写/AI 翻译/字幕}`）；id 失效按 auto 重选；行下小字「字幕由 B 站 AI 自动生成或用户上传，可能存在错别字，仅供参考」；
  - 弹幕行：checkbox「同时导出弹幕（XML + ASS）」；`danmakuCount === 0` 禁用旁注「该视频暂无弹幕」；勾选后出现子勾选「包含历史弹幕（较慢）」；小字「弹幕为 B 站实时弹幕，切片时自动按时间裁剪；ASS 可直接挂载播放」。
- [TaskRow.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/tasks/TaskRow.tsx)：completed 时在 outputPath 下逐行展示 srt/xml/ass 路径；`companionWarnings` 逐条 warning 小字。
- [SettingsView.tsx](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/ui/components/settings/SettingsView.tsx)：下载偏好加四行——「下载时附带字幕」开关、「字幕语言」（自动（中文优先）/中文（简体）/英文/日文/视频原声，仅开启时启用）、「下载时附带弹幕（XML + ASS）」开关、「附带弹幕时包含历史弹幕（较慢）」开关（仅弹幕开启时启用）。

### CLI

- [parse.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/parse.ts)：
  - export 加布尔 flag `--with-subtitle`、`--with-danmaku`、`--danmaku-history`；help 文本补充；
  - 校验：前两者仅允许 video/audio；`--danmaku-history` 必须与 `--with-danmaku` 同用；续传模式沿用白名单拒绝新参数。
- [schema.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/schema.ts)：`CliRecipe` 加可选 `withSubtitle?`、`withDanmaku?`、`danmakuHistory?` 布尔并校验。
- [taskBuilder.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/taskBuilder.ts)：
  - `CliPrefs` 加三布尔；三处 spec 构建/旧清单恢复（缺失按 false）透传；
  - `prepareCliTask`：`includeSubtitles = outputKind==='subtitle' || prefs.withSubtitle`；withSubtitle 先按 `--subtitle-id`/`--subtitle-lang` 精确选，缺省 `pickCompanionSubtitle(subs, 'auto')`，选不到 push warning 并静默关闭；弹幕进 plan `{ history: prefs.danmakuHistory }`。
- [resolve.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/commands/resolve.ts)：JSON catalog subtitles 带 `sourceKind`，video 对象加 `danmakuCount`；人类输出加「弹幕：N 条（全视频汇总）」行。
- [export.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/commands/export.ts)：
  - `TaskOutcome` 加 `subtitlePath?`、`danmakuXmlPath?`、`danmakuAssPath?`、`companionWarnings?`，从 ExportResult 填充；
  - NDJSON results 自动带上；人类输出在成品行下列附带路径，warning 以 `· ...` 行展示。
- [SKILL.md](file:///d:/myProject/asoul-cut/apps/desktop-tauri/skills/asoul-cut-cli/SKILL.md)：同步三个 flag、recipe 字段与 results JSON 新字段（稳定契约必须随代码更新）。

## 实施步骤（依赖顺序）

1. types + normalize：sourceKind 与 danmakuCount，真实响应核对；
2. Rust `fetch_bytes` + 注册 + `platform/download.ts`；
3. 弹幕 protobuf 解码 + 当前分段拉取 + XML 生成（真机核对字段）；
4. ASS 排版器（先样例弹幕单测/人工比对，再接入）；
5. 历史弹幕：index.so 月份解析 + history 逐月拉取；真机验证是否强制 wbi，按需实现 wbi.ts；
6. settings 模型 + App 透传；共享字幕选择纯函数；
7. planner：companionSubtitle/companionDanmaku 输入输出；
8. drafts：字段、catalog、默认应用、refresh/prepare、旧数据归一化与校验器；
9. recipe + createDownloadTask + taskRecovery；
10. BatchDownloadPanel：includeSubtitles 与默认应用；
11. exportClip：附带动作编排与结果字段；
12. GUI：DraftTrackOptions → TaskRow → SettingsView 及样式；
13. CLI：parse/schema/taskBuilder/resolve/export 输出 → SKILL.md；
14. 全量检查与手测。

## 验证

- `pnpm --filter asoul-cut-desktop-tauri run check`（typecheck + build:web + cargo/clippy + AST/IPC 门禁 + 文档链接）；
- GUI 手测（用户终端启动 dev）：
  1. 有字幕有弹幕视频：勾选→来源标记正确→导出后得同名 mp4+srt+xml+ass；播放器挂载 ass 弹幕方向/颜色/停留正常；切片视频 srt/xml/ass 起点与成片对齐；
  2. 切片音频：srt 与 xml/ass 均按输入时间裁剪；
  3. 无字幕/无弹幕视频：对应勾选框禁用；
  4. 断网/接口失效：主产物完成、卡片显示各 warning；
  5. 全局开启后合集批量：草稿自动勾选并按语言偏好选中；
  6. 历史弹幕：勾选后进度逐月上报、去重正确、月份截断有 warning；
  7. 任务中断→恢复：附带身份（含 history）正确恢复；旧草稿/旧任务记录不丢失；
  8. XML 能被第三方弹幕工具读取；高密度弹幕视频观察 ASS 碰撞丢弃是否可接受。
- CLI 手测：
  9. `resolve --json` 含 sourceKind 与 danmakuCount；
  10. `export <BV> --with-subtitle --with-danmaku [--danmaku-history]`（full/clip 各一）：四件套齐全，切片时间对齐；NDJSON results 与人类输出含路径；
  11. `--subtitle-lang zh-CN` 精确选择；无匹配时任务成功且带 warning；`--danmaku-history` 单独使用报错（退出码 2）；
  12. recipe-file 写 `withSubtitle/withDanmaku/danmakuHistory` 批量执行；`-k subtitle` 与附带 flag 同用被拒；
  13. Ctrl+C 后 `--resume`：附带身份恢复；results 字段完整。

## 风险与处理

- **B 站字段与文档不一致**（字幕 sourceKind、弹幕 protobuf、history 月份字段）：解码器跳过未知字段、字幕降级 unknown，主产物不受影响；据真实响应修正；
- **history 强制 wbi 签名**：真机先验证；需要时新增 wbi.ts（nav key 内存缓存 + 内置 MD5），不碰现有无签名接口；仍失败则历史弹幕降级 warning，当前弹幕不受影响；
- **历史弹幕请求量大**（每月 1 次、门控 1s）：默认关闭、进度可见、200 请求上限截断；老视频只选当前弹幕也成立；
- **ASS 排版为近似实现**（宽度估算、无字体测量）：定宽泳道碰撞可能轻微重叠或多丢，属业界转换器通行取舍；不为此引入原生字体依赖；
- **批量解析变慢**（每 P 多一次 player 请求）：串行门控已存在，字幕列表是勾选 UI 的必要信息；如实测过慢再改为「勾选时懒加载」；
- **附带阶段取消的语义**：主产物已发布即算完成，附带按未完成 warning 并清理临时文件；
- **同名 srt/xml/ass 冲突**：复用 getDestinationPath 的时间戳避让；
- **旧草稿/旧 recipe 兼容**：新字段全部可选，读入归一化补默认；
- **CLI 与 GUI 默认值解耦**：CLI 不读 GUI 设置，必须显式开启，脚本行为不随界面配置漂移。
