# asoul-cut-cli 完整参考

本参考描述 `src-tauri/cli` 与共享内核的实际契约。母版版本和本机路径由导出器写入
SKILL.md 的 metadata；遇到旧二进制，以它的 `--version` 和子命令 `--help` 为准。
CLI 在 Windows/macOS 本机执行，不启动 Tauri 窗口或 WebView。

AI 默认通过宿主的命令执行工具在后台直接调用 CLI，不另开独立终端窗口。
Windows CLI 是控制台程序，窗口是否出现取决于调用方的启动方式；
内置 FFmpeg 在 Windows 使用 `CREATE_NO_WINDOW`，macOS 不启动 Terminal 应用。
正常执行结束后，CLI 输出最终结果、完成 IO 与任务生命周期收尾并自行退出。
宿主的终端标签或 shell 会话可能仍为空闲状态，由 AI 在工具支持时释放自己创建的
会话；用户无需手动关闭。会话释放不删除成品、任务卡片或断点，也不得终止仍运行的下载。
隐藏窗口不会自动提供 SIGINT/Ctrl+C 能力，取消仍须遵守下文的中断协议。

## 命令与输入模式

```text
asoul-cut-cli auth status [--json]
asoul-cut-cli auth login [--force] [--qr-file PNG] [--json]
asoul-cut-cli auth logout [--json]
asoul-cut-cli resolve BV或视频URL或合集URL [选项]
asoul-cut-cli export BV或视频URL [选项]
asoul-cut-cli export --recipe-file plan.json [选项]
asoul-cut-cli export --resume 完整任务UUID [选项]
asoul-cut-cli export --resume-batch 完整批次UUID [选项]
asoul-cut-cli tasks list [选项]
asoul-cut-cli tasks rm 完整任务UUID... [选项]
asoul-cut-cli tasks clean [选项]
asoul-cut-cli skill export --output skill.zip [--json]
asoul-cut-cli diagnostics export --output diagnostics.txt [--json]
asoul-cut-cli --help
asoul-cut-cli --version
```

- 账号、下载与任务命令接受 `--accept-disclaimer`、`-h` / `--help`。
  声明开关持久保存用户同意，不能自动代替用户确认。
- auth、resolve、tasks、skill export、diagnostics export 仅提供 `--json`；
  媒体 export 提供 `--json` 或 `--json-events`，互斥。`auth login --json` 自动启用扫码 NDJSON。
- 帮助支持 `auth --help`、`tasks --help`、`skill --help`、`diagnostics --help`
  以及具体子命令帮助。
  根帮助 `help` / `-h` / `--help`、版本 `-v` / `--version` 不接受额外参数，
  均不加载业务环境。帮助不能与机器模式组合。
- 选项支持 `--key value` 或 `--key=value`；布尔开关不接受 `=true`。
  有值选项不能重复；只有 `-P`、`-k`、`-h` 这些短选项，不支持拼接。
- export 的视频位置参数、recipe-file、resume、resume-batch 必须四选一。
  没有交互式 stdin 配方输入。

### Skill 导出

```sh
asoul-cut-cli skill export --output "./asoul-cut-cli-skill.zip" --json
```

- 只接受必需的 `--output` 与可选的 `--json`、`--help`；不接受位置参数、
  `--json-events` 或 `--accept-disclaimer`。帮助不能与机器模式组合。
- 输出必须为 `.zip` 文件，父目录已存在；相对路径基于进程工作目录，
  不展开字面量 `~` 或环境变量。已有同名文件返回 `IO_ERROR` / 退出码 1，
  不覆盖；同目录事务写入，失败清理本次临时文件。
- 在加载业务环境之前执行，不读取应用数据、声明、账号或 Agent 安装目录，
  不运行 GUI、HTTP 或 FFmpeg。
- ZIP 只包含 `asoul-cut-cli/SKILL.md`、
  `asoul-cut-cli/references/cli-reference.md`、
  `asoul-cut-cli/examples/recipe.example.json`。模板编译进程序，保留相对引用，
  版本来自 CLI crate（与应用同步），入口是当前真实可执行文件绝对路径。
- 成功 JSON 使用统一终态协议：

  ```json
  {
    "v": 1,
    "exitCode": 0,
    "status": "success",
    "version": "当前CLI版本",
    "cliPath": "当前CLI绝对路径",
    "outputPath": "导出ZIP绝对路径"
  }
  ```

GUI“高级设置 → AI 助手 Skill → 导出 ZIP”使用同一生成逻辑。工具加载目录由
宿主和用户管理，应用不再提供各工具的安装、更新或移除入口。版本核对及副本
更新流程见主说明；更新文件后可能需要刷新技能或新开会话。

### 诊断日志导出

```sh
asoul-cut-cli diagnostics export --output "./asoul-cut-diagnostics.txt" --json
```

- 只接受必需的 `--output` 与可选的 `--json`、`--help`；不接受位置参数、
  `--json-events` 或 `--accept-disclaimer`。帮助不能与机器模式组合。
- 输出必须为 `.txt` 文件，父目录已存在；相对路径基于进程工作目录。
  已有同名文件返回 `IO_ERROR` / 退出码 1，不覆盖；同目录事务写入。
- 在加载设置、声明、账号与网络之前执行；只定位系统目录与随包 FFmpeg 路径，
  不运行 GUI、HTTP 或媒体进程，因此无需登录与软件声明。
- 读取应用私有目录 `private/logs`：`desktop.log` 与归档 `desktop.1.log`、
  `desktop.2.log`，每份上限 1 MiB，共 3 份；写满后轮转并丢弃最旧一份。
  导出把概要与全部保留日志按从旧到新合并成一份文本，段间有
  `===== desktop.N.log =====` 分隔。
- 记录内容：应用版本、系统、日志目录、FFmpeg 来源，以及任务开始/阶段/工具/完成/失败、
  前端未捕获异常与原生 panic。任务失败含错误码、原始消息、发生阶段、bvid/cid 与本地
  输出路径；IO 与 FFmpeg 启动失败会带具体文件或可执行文件路径；
  不记录 Cookie、Authorization 或签名 URL 查询串。
- 成功 JSON：

  ```json
  {
    "v": 1,
    "exitCode": 0,
    "status": "success",
    "outputPath": "导出TXT绝对路径",
    "logDirectory": "日志目录绝对路径",
    "bytes": 1234
  }
  ```

  尚无日志时仍成功导出，报告仅含概要与系统信息；`bytes` 可很小，不代表应用没有报错。

### 支持的来源

普通 BV 为 `BV` + 10 位字母数字。支持 `BVxxxxxxxxxx-P2`、
`BVxxxxxxxxxx_p2`、`BVxxxxxxxxxx/p2` 或视频 URL `?p=2`。
显式 `--page` 优先于来源的 P；没有指定时为 P1。时间从选中 P 的开头算起；
视频 URL 的 `t` 参数不会作为 export 的 start。

UP 主合集支持以下两种 HTTPS URL，mid 和 sid 均须为正整数：

```text
https://space.bilibili.com/{mid}/channel/collectiondetail?sid={sid}
https://space.bilibili.com/{mid}/detail?sid={sid}
```

合集只供 resolve，导出须展开为 BV/page 配方。普通多 P 与合集不同：
一个 BV 的多个 `parts` 是分 P；合集 `entries` 是多个 BV，每个 BV 又可能有多个 P。
不要直接传合集 URL 给 export。

不提供 AV-only 解析、b23 短链跳转、搜索视频、番剧/影视/课堂、直播下载或 FLV 导出。
某个普通 BV 恰好是 UP 上传的录播，不代表 CLI 支持直播接口。

## 声明、登录与权限

账号、解析、媒体导出与任务命令先检查与 GUI 共享的声明状态；未接受返回
`DISCLAIMER_REQUIRED` / 退出码 2，且不会自动读取 stdin 等待同意。
用户接受后可给原命令追加 `--accept-disclaimer`，或在 GUI 确认。

软件声明与 GUI 条款一致，维护来源为 `src/services/settings/disclaimer.ts`：

1. 本软件只提供视频解析，不提供任何资源上传、存储到服务器的功能。
2. 本软件仅解析来自 B 站 UP 主上传的普通单视频、合集和分集视频。
3. 本软件解析得到的内容均来自 UP 主上传、分享，其版权均归原作者所有。
4. 本软件仅可用作学习交流使用，未经原作者授权，禁止用于其他用途。
5. 本软件是免费纯净的，禁止以任何付费方式分发该软件。
6. 因使用本软件产生的版权问题，软件作者概不负责。

### auth

| 命令/选项 | 实际行为 |
| --- | --- |
| `auth status` | 在线校验系统凭据；有效时返回用户，无有效登录时退出 3 |
| `auth login` | 已有效登录直接返回当前用户；否则扫码并保存系统凭据 |
| `auth login --force` | 先离线退出，再扫码；扫码失败后不会自动恢复旧账号 |
| `--qr-file PNG` | 指定二维码 PNG；默认应用缓存 `temp/login-UUID.png`，以事件路径为准 |
| `auth logout` | 离线删除系统凭据，幂等；系统库删除失败仍明确报错 |

凭据保存于 Windows 凭据管理器或 macOS Keychain，与 GUI 共用。不要手工写 Cookie、
将 Cookie 放进配方或请求用户导出 Cookie。

人类模式在 stderr 显示半块字符二维码，同时生成 PNG。机器模式只通过 stderr
`login.qrFile` 提供 PNG 路径，不提供 base64 或可打开的 qrUrl。
保持进程运行并及时展示 PNG；用户用哔哩哔哩手机 App 扫码、点击确认。

扫码事件 status 为 `switching`（仅 force）、`waiting`、`scanned`、
`confirmed`、`expired`。并非每次都会出现所有状态。
`requiresHuman`、`expiresInSeconds`、`user` 等字段随状态变化；
`qrFile` 可以为 null。约 180 秒过期，PNG 写入失败为
`QR_FILE_WRITE_FAILED`，需要修正路径或改用 GUI 登录。
最终 stdout 与进程退出码决定登录是否成功，扫码事件不是最终结果。

auth 成功示意：

```json
{"v":1,"loggedIn":true,"user":{"id":123,"name":"用户","avatarUrl":"","isVip":false},"status":"success","exitCode":0}
```

未登录的 auth status 在同一文档返回 `loggedIn:false`、`user:null`、`error`、
`status:"failed"`、`exitCode:3`。在线校验失败可能是网络错误，不能一概当成未登录。

resolve/export 默认要求有效登录；只有 resolve 支持 `--allow-anonymous`。
匿名清单通常仅到 480P，字幕可能缺失；此时 `loggedIn:false`、`degraded:true`。
登录也不保证拥有所有清晰度：逐项检查清单、账号权限、源视频是否提供该轨道。
高画质或 Hi-Res 缺失时，CLI 无法绕过 B 站权限，也不能靠选项生成原本不存在的轨道。

## resolve

| 选项 | 行为 |
| --- | --- |
| `-P, --page N` | 正整数；覆盖来源中的 P |
| `--all-parts` | 逐 P 获取可播放轨道与 recipeCandidate |
| `--boundaries` | 获取按当前 GUI 画质偏好选中视频轨的 sidx 时间点 |
| `--allow-anonymous` | 未登录时允许降级元数据解析 |
| `--json` | stdout 单份 JSON，stderr 静默 |

合集链接不能带 page、all-parts、boundaries，错误为退出码 2。
resolve 没有 quality、video-codec 或 audio-codec 选项；不能用 export 的 flags
改变 resolve 的预览轨道。解析需要联网，批量时串行进行，避免密集并发。

视频 JSON 的关键字段：

| 路径 | 含义 |
| --- | --- |
| `kind` | `"video"` |
| `video` | BV、标题、UP、封面、时长、规范 URL 等元数据 |
| `parts[]` | 全部分 P 的 `page`、`cid`、`title`、`durationSeconds` |
| `selectedPage` | 本次选中 P；all-parts 时仍保留该值 |
| `resolvedParts[]` | 默认仅选中 P；all-parts 才包含逐 P 轨道结果 |
| `resolvedParts[].catalog.qualities[]` | `id`（qn）、`key`、`label`、`access`、`video` |
| `catalog.audioTracks[]` | 音轨 `id`、`codecFamily`、`codecs`、`bandwidth` 等 |
| `catalog.subtitles[]` | 字幕 `id`、`language`、`label`、`sourceKind` |
| `catalog.subtitleError` | 可选字幕解析错误；不代表整次视频解析失败 |
| `resolvedParts[].recipeCandidate` | 按 GUI 画质偏好匹配出的 camelCase 视频导出候选 |
| `resolvedParts[].boundaries` | 仅请求 boundaries 时有，见切片章节 |
| `collection` / `collectionError` | 视频归属合集预览或可选加载错误 |
| `loggedIn` / `degraded` / `degradedReason` | 登录与匿名降级状态 |

轨道不含 `urls`，不要从输出推测或缓存签名 CDN 地址。`qualityId` 只是 qn，
不是唯一视频轨身份；同一 qn 可能有 H.264/HEVC/AV1 多条。
`boundaries.videoTrackKey` 标识预览轨道，但不是配方字段。
候选的可选选择字段不可用时会省略；`matchWarnings` 是回退解释，
`matchError` 表示无法完整匹配视频组合。其他可选元数据可能为 null。

字幕 `sourceKind` 为 `user`、`ai-transcribe`、`ai-translate`、`unknown`；
字幕 ID 与 language 是两个概念。AI 字幕来自 B 站现有轨道，不是 CLI 自行转写。
`video.danmakuCount` 是视频级汇总，可能为 null，不能当作当前 P/片段的导出条数。

合集返回 `kind:"collection"` 和 `collection`，含 `id`、`mid`、`title`、
`total`、`complete`、`entries[]`。条目含 `order`、`bvid`、`title`、`section`，
可带 `preview`。按 entries 顺序生成任务，需要全部 P 时继续展开每个 BV。

## export

### 快捷模式参数

| 选项 | 默认值与约束 |
| --- | --- |
| `-P, --page N` | 正整数；默认来源的 P 或 1 |
| `-k, --kind KIND` | `video` / `audio` / `subtitle` / `danmaku`，默认 video |
| `--full` / `--clip` | 互斥；默认 full，给时间时默认 clip |
| `--start T` / `--end T` | 两者均需指定；SS / MM:SS / HH:MM:SS，秒可小数 |
| `--quality QN` | 正整数 qn；不存在时按回退策略处理 |
| `--height-max H` | 2160 / 1080 / 720 / 480 / 360；省略表示不限 |
| `--video-codec C` | h264 / hevc / av1，默认 h264 |
| `--audio-codec C` | aac / flac / ec3，默认 aac |
| `--no-audio` | 只用于视频导出：不下载也不封装音频，产出纯画面 MP4 |
| `--no-fallback` | 禁止画质/编码/音质回退；默认允许 |
| `--subtitle-id ID` | 当前 P 的真实字幕 ID |
| `--subtitle-lang LANG` | 当前 P 清单中的语言；显式 ID 优先，未命中可再匹配语言 |
| `--with-subtitle` | video/audio 成功后附带外置同名 SRT |
| `--with-danmaku` | video/audio 成功后附带 XML 与 ASS |
| `--out DIR` | 默认 GUI 配置目录，否则 Downloads 下的 A-SOUL Cut |
| `--name NAME` | 不含扩展名；规整非法字符，不覆盖现有成品 |
| `--name-with-range BOOL` | 切片文件名是否追加实际区间；默认 true，`false` 关闭 |
| `--strict-boundaries` | 视频请求时间不在合法边界则报错，不能提供精确剪辑 |
| `--ffmpeg-source SOURCE` | bundled / system，默认 bundled |
| `--json` / `--json-events` | 最终 JSON / 最终 JSON 加 stderr NDJSON |

CLI 快捷导出的画质默认独立于 GUI qualityPreferences；resolve 的候选却使用
GUI qualityPreferences。默认输出目录、临时目录和附带字幕的语言选择读取本机设置。
字幕/弹幕的**启用状态**必须显式给开关，不继承 GUI 的启用开关。

### 选轨与输出格式

- 不指定 qn 时：选择高度上限内的最高普通 SDR 档，档位优先，再按视频编码偏好、
  带宽匹配。不会优先降画质来保留编码。自动匹配不选择 HDR/杜比视频等非普通 SDR 档。
- 视频编码回退顺序：h264 → hevc → av1；hevc → h264 → av1；
  av1 → hevc → h264。禁止回退时不满足要求直接失败。
- 显式 qn 时先在该 qn 内选编码；不存在时可按偏好回退。
  qn 命中时优先于 heightMax，因此表达固定画质时用 qn，
  表达“最高不超过某分辨率”时仅用 heightMax。
- 音频选目标 codec 中带宽最高的轨道。FLAC/EC-3 缺失时，允许回退则只退 AAC；
  AAC 缺失不会自动升级到 FLAC/EC-3。
- 配方 `audioId` 优先于音频 codec 偏好；音轨存在时按该 ID 导出。
  CLI 没有 `--audio-id` 或 `--quality-id` flags。
- `--no-audio`（配方 `noAudio`）只对 video 生效：完全不下载音频轨，成品 MP4 只有
  画面，`result.mediaDescription` 末尾为 `无音频`。它与 `-k audio` 互斥（报参数错误）；
  指定后 `--audio-codec` / `audioId` 不再影响选择。
- Video 为 MP4；AAC/EC-3 音频为 M4A；FLAC 音频为 FLAC；字幕为 SRT。
  独立弹幕为 XML + ASS。
  实际扩展名由选中的轨道决定，回退可能改变文件类型。
- 视频和 AAC/EC-3 音频采用 stream copy；FLAC 音频路径使用 FLAC 无损编码。
  `--audio-codec flac` 选择源 FLAC/Hi-Res 轨道，不会把普通 AAC 伪装为 Hi-Res。

明确要求固定画质/编码/音轨时应禁用回退；无需满足硬要求时允许回退，但交付须说明
`warnings` 和 `result.mediaDescription` 中的实际选择。

### 字幕与弹幕

独立字幕 `kind:subtitle` 必须显式选 id 或 language，不自动取首条；只转换已有
B 站字幕，不提供语音识别。独立字幕不能 withSubtitle/withDanmaku。

独立弹幕 `kind:danmaku` 同时生成 XML + ASS，无需媒体/字幕轨道或 FFmpeg，
不请求播放地址。支持 full 或 clip（start/end），切片从所选起点平移时间轴。
不支持 withSubtitle/withDanmaku。无可导出的弹幕返回 `EMPTY_DANMAKU` / 退出码 1。
`result.outputPath` 为 XML，`danmakuXmlPath` / `danmakuAssPath` 为双文件路径；
`sourceBytes=0` 表示未统计 protobuf 字节数，`durationSeconds` 仍为计划范围。

```sh
asoul-cut-cli export BV1rR4y157pq -k danmaku --json-events
asoul-cut-cli export BV1rR4y157pq -k danmaku --start 00:30 --end 01:30 --json-events
```

附带字幕：显式 id/language 优先，否则读取 GUI 的语言偏好：
auto 优先中文用户字幕，再中文 AI 字幕，再非中文首条，最后清单首条；
zh/en/ja 取语言前缀匹配首条；original 优先非中文首条，再退 auto。
“original” 是选择策略，不是语言真伪的保证。

无目标附带字幕在准备阶段跳过，说明在单项 `warnings`；实际附带生成失败在
`result.companionWarnings`。附带失败保留成功主文件，并可能仍退出 0。
需要逐一核对用户要求的伴随路径，不能把主文件成功等同于全部产物成功。

媒体与伴随字幕/弹幕同目录、同 basename，按同一导出计划区间过滤并从 0 平移。
它们为外置文件，不烧录。单独按原请求范围导字幕可能与吸附后的成片错位。
若后处理重编码补切，还必须按补切偏移重新裁剪/平移这些文件。
弹幕仅取当前弹幕池，不提供历史查询；XML/ASS 作为一对发布，失败时清理本次已发布的半对。

### 工具与路径

bundled 校验包内固定 FFmpeg；system 固定 PATH 的原生 FFmpeg，不静默回退，
不接受 shell 脚本代替原生工具，不提供 `--ffmpeg-path` 或任意 argv。
工具缺失/不兼容为 `TOOL_*` / 退出 5，媒体大文件下载前检查；此前可能已做 API/索引请求。
字幕/弹幕任务完全不需 FFmpeg。正式包不保证附带 ffprobe。

相对 out、recipe-file、qr-file 基于**调用进程工作目录**，不是配方文件父目录。
不展开 JSON 或引号中的 `~`、`$HOME`、`%USERPROFILE%`；先在调用方解析绝对路径。
CLI 按显式路径做会话授权，进程退出收回；不要修改内部授权文件解决路径错误。

默认单任务名称包含视频/P 信息，批量加序号；切片默认附实际区间。
name 由用户自定义，仅规整非法字符；显式 name 覆盖默认名称，批量的命令行 name
覆盖每一项，容易重名。
`nameWithRange`（默认 true）控制切片文件名是否追加实际区间，默认名与自定义名都适用；
视频切片取 sidx 吸附后的实际区间（不是请求的 start/end），音频等不吸附视频边界；
关闭用 `--name-with-range false` 或配方 `nameWithRange:false`。
例如 `name` 为 `01_开场`、实际区间 30–92 秒时，成品名为
`01_开场_00m30s-01m32s.mp4`。文件名时间四舍五入到整秒，与界面时间选择器一致；
精确边界仍只出现在 `boundary.actual` / `actualRange`。
不覆盖现有主文件或伴随文件；`OUTPUT_COLLISION` 需换名称/目录。

## 配方

UTF-8 严格 JSON，顶层单对象或 1–1000 项对象数组，文件最多 4 MiB。
所有条目先解析校验，再创建任务；JSON/字段错误不能当作某项运行失败跳过。

| 字段 | 类型 / 默认值 |
| --- | --- |
| `bvid` | 必填标准 BV 字符串；不是 URL |
| `page` | 正整数，默认 1 |
| `kind` | video / audio / subtitle / danmaku，默认 video |
| `scope` | full / clip；有 start/end 默认 clip，否则 full |
| `start`, `end` | 非负有限秒数或时间文本；clip 必须都有，full 不能有 |
| `quality` 或 `qualityId` | 正整数 qn；同时指定不同值报错，通常只写一个 |
| `heightMax` | 2160 / 1080 / 720 / 480 / 360；省略不限，不能显式写 0 |
| `videoCodec` | h264 / hevc / av1，默认 h264 |
| `audioCodec` | aac / flac / ec3，默认 aac |
| `noAudio` | boolean，默认 false；仅 kind=video 可写 true，导出纯画面 |
| `audioId` | 可选正整数，精确选音轨 |
| `allowFallback` | boolean，默认 true |
| `subtitleId`, `subtitleLang` | 可选非空字符串，独立字幕至少一个有效目标 |
| `withSubtitle`, `withDanmaku` | boolean，默认 false，不能用于 subtitle 主任务 |
| `out`, `name` | 可选非空字符串 |
| `nameWithRange` | boolean，默认 true；切片文件名是否追加实际区间，默认名与自定义名都适用 |

已知可选字段无值时省略，不能写 null。数字字段不是字符串，布尔字段不是
`"true"`。忽略的额外展示字段可随 recipeCandidate 提交，但未知键不会帮你发现
拼写错误；构造配方只使用表中的字段。不包含 cid、Cookie、签名 URL 或内部 recipe v3。

快捷字段与配方对应：`--quality` → qualityId，`--height-max` → heightMax，
`--with-subtitle` → withSubtitle，`--no-audio` → noAudio。严格边界和工具来源是**命令行执行开关**，
不能写 `strictBoundaries`、`ffmpegSource` 指望生效。

配方模式仅允许 recipe-file、out、name、name-with-range、
ffmpeg-source、strict-boundaries、json/json-events、accept-disclaimer 和帮助。
时间/轨道/伴随开关另写命令行会报错。
命令行 out/name 覆盖全部条目的对应字段；数组一个对象也只是单任务，没有批次 ID。

示例文件见 SKILL.md 引用的 `examples/recipe.example.json`。它展示结构，
实际使用需核对 BV、P 时长、轨道与伴随可用性；切片示例依赖默认开启的区间后缀。

## 切片时间与核验

**默认视频切片不是任意时间的精确裁剪。** 当前流程为 sidx 分段下载、容器处理、
FFmpeg stream copy；没有视频重编码或下载后的精确补切选项。

1. 请求 start/end 从当前 P 的开头算起，至少 0.1 秒；起点须在原片内，
   终点不得超过 P 时长（内部仅留 0.05 秒元数据容差）。
   原始请求在吸附前检查，防止超长请求被悄悄截回尾部。
2. 非严格模式开始向前、结束向后选择合法边界；实际结果可能扩大，
   不保证 30–90 秒得到恰好 60 秒，也不能假设所有视频的偏差相同。
   首个边界保留 sidx 的 earliest_presentation_time；若请求起点早于它，
   会采用首个可用边界。例如请求 0–5 秒可能采用 0.023–5.023 秒，
   此时开始晚 0.023 秒，不满足“开始必然提前”的假设。
3. 严格模式要求起点在 `startTimes`，终点在 `endTimes`，内部匹配容差为
   0.0005 秒。该容差用于边界数值比较，**不是成片精度保证**。
4. 视频边界随 BV/P/视频轨改变，不能用另一个 P、画质或编码的边界。
   音频不做视频边界吸附，但 AAC/EC-3 的包粒度与时间戳仍可能产生偏差；
   FLAC 走无损编码也需按成品实测判断，不能统一声称所有音频是 21ms 精度。
5. `boundary.requested` 为原请求，`boundary.actual`、`taskStart.range`、
   成功项 `actualRange` 为**源视频的计划采用区间**，不能当作逐帧成品测量。
   正式 release 的 `result.durationSeconds` 使用计划值；debug 使用 ffprobe 测量，
   它的宽松时长检查也不是逐帧验收。

预览命令：

```sh
asoul-cut-cli resolve "BV1rR4y157pq" -P 1 --boundaries --json
```

预览输出 `resolvedParts[].boundaries` 含 qualityId、videoTrackKey、startTimes、endTimes。
预览使用 GUI 画质偏好。要复用它的边界，采用同条目的 recipeCandidate，
检查 matchError/matchWarnings、指定期望编码并禁止回退，再给实际合法 start/end、
scope:"clip"，执行 `export --recipe-file "plan.json" --strict-boundaries --json-events`。
resolve 无目标视频轨时 boundaries 是 error 对象；不可当作空边界自动剪辑。

默认吸附输出示意（数值仅为解释结构）：

```json
{
  "v": 1,
  "seq": 3,
  "type": "boundary",
  "taskId": "完整任务UUID",
  "batchId": null,
  "requested": {"startSeconds": 30, "endSeconds": 90},
  "actual": {"startSeconds": 28.023, "endSeconds": 92.023},
  "snapped": true
}
```

此例应告诉用户“请求 30–90 秒，实际采用 28.023–92.023 秒，开始提前 1.977 秒、
结束延后 2.023 秒”。不要说“精确裁剪成功”。旧版本 boundary 事件可能无 taskId，
按串行执行顺序及后续 taskStart/最终结果关联，不假造字段。

如果用户明确需要精确切点，说明 CLI 原生能力不能保证。若要另外补切，应取得覆盖
目标区间的素材，再在独立处理步骤重编码；相对起点是请求起点减素材实际起点。
视频、音频与伴随字幕/弹幕必须共同处理并实测。仅加 `-ss` 或继续 `-c copy`
不能保证精确视频切点。

可用 ffprobe 时检查成品流、时长与时间戳：

```sh
ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name,start_time,duration -of json "/absolute/path/output.mp4"
```

同时检查成片起止画面/音频是否对应原视频位置。总时长相符不证明起点正确，
播放器显示时长也不是源时间映射。未实际核验时直接报告计划区间与精度限制。

## 任务、恢复与清理

CLI 卡片独立于 GUI 下载队列：应用数据下 `cli-tasks/任务UUID.json`，
批次清单 `batch-批次UUID.json`，工作区为配置/平台默认根下 `tasks/cli/任务UUID/`。
不要编辑这些内部文件、删除 guard 或把 GUI 历史直接当作 CLI 配方。

状态为 pending → running → completed / failed / paused。运行心跳约 1.5 秒，
列表 `alive` 依据 running 且心跳未超过约 30 秒；它是展示投影，不是独占锁。
新锁协议持有 OS guard，进程退出即释放，可早于心跳过期接管；
旧锁可能仍需等心跳超时。OS 锁占用时报 `TASK_BUSY` / 退出 6，不强行删锁。

首次 SIGINT/Ctrl+C 请求取消并等待 IO/进程收尾，未完成的当前任务通常落 paused、
保留检查点，退出 130。信号事件 `aborted` 只是取消请求，不能立刻认为文件已关闭。
主文件已发布后在伴随阶段取消也可能保留 completed 主任务，按最终卡片核对。
3 秒内第二次 Ctrl+C 强退，无摘要保证，卡片可能仍 running。
SIGTERM/强杀不是这条安全取消协议。

### 恢复

- `export --resume UUID`：恢复卡片冻结的计划并重新解析实时轨道/地址，
  检查点有效才复用，身份/索引变化可能重新下载。
- pending 卡仅有 spec 时，恢复时才准备、选轨并冻结 recipe；不能假定它已有成品计划。
- completed 返回原 result 和 `skippedCompleted:true`；不检查成品是否仍存在，
  不重新下载、不补导失败伴随文件。要改变参数或补做产物需新任务。
- `export --resume-batch UUID`：按清单顺序恢复；completed 跳过，
  缺失卡片返回 `ok:false,deleted:true`，不重新创建。
- 输入 UUID 必须完整，不接受短 ID。单任务缺卡、批次清单缺失为 NOT_FOUND / 退出 1。
  清理最后一张关联卡片会清掉批次清单，之后不能再续跑该批次。
- 恢复仅允许 resume 或 resume-batch、ffmpeg-source、json/json-events、
  accept-disclaimer 和帮助。不能覆盖 out/name/选轨/时间/伴随/严格模式。
- 打印的 resumeCommand 保留本次显式工具来源和机器模式，入口统一为
  asoul-cut-cli；PATH 未配置时需换为 metadata 的本机入口。

### 批量停止与计数

数组多于一项先生成批次 ID、清单和 pending 卡，逐项串行执行。
单项取消、登录错误、网络/限流错误（退出 130/3/4）停止取后续项；
其他错误一般继续。不是“任何失败都继续”，也不是“任何失败都取消整批”。

最终计数：succeeded 是本次新成功项，不含 skippedCompleted；
failed 不含 deleted；remaining 是未尝试项。检查这些字段和每项 ok，
不要仅以总退出码 0 判断所有任务都实际下载了文件。
批量普通错误沿用首个错误退出码，取消优先为 130；没有独立的“部分失败码”。

### tasks

| 命令 | 范围 |
| --- | --- |
| `tasks list --status S --page N --limit N --json` | 更新时间倒序；page 默认 1，limit 默认 100，1–500 |
| `tasks rm UUID... --json` | 删除指定卡片与工作区；多个 ID 逐项处理，活任务报忙 |
| `tasks clean --json` | 清理所有非存活 CLI 卡片与工作区，活任务跳过 |
| rm/clean 的 `--include-output` | 同时删除主产物（独立弹幕为 XML + ASS），不删除媒体的 SRT/XML/ASS 伴随文件 |

status 只能是 pending/running/paused/completed/failed。
list 的 items 是卡片对象，含 origin、id、batchId、batchIndex、status、时间、
title、bvid、page、原调用 command、spec、recipe、progress、error、result、派生 alive。
各阶段可选字段不同。崩溃记录可能仍为 running，查 paused 不能覆盖所有中断任务。

**clean 会删除 pending、paused、failed 的续传入口与分块数据，也会删除 completed
卡片。** 不作为导出后的自动步骤。默认保留主文件和伴随文件；
include-output 只删主文件，删除伴随文件须另按用户授权处理真实路径。

## 输出协议

正常业务机器模式 stdout 恰好一份 JSON，统一 `v:1`、`status`、`exitCode`。
非事件模式 stderr 静默；export json-events 和 auth login json 输出 stderr NDJSON。
强退、执行中 CARD_GONE、输出管道断开可能无终态；空 stdout 不能判成功。
输出管道断开甚至可能退出 0，需要同时检查终态和文件。

通用错误：

```json
{"v":1,"status":"failed","exitCode":2,"error":{"code":2,"kind":"INVALID_ARGUMENT","message":"具体原因","retryable":false}}
```

任务开始后的失败通常在 `results[].error`，不是顶层 error。
error.code 是退出码，error.kind 才是业务错误类别；
retryable 当前只按退出码 4/6 标 true，不表示可以无限重试。

export 成功项结构示意：

```json
{
  "v": 1,
  "status": "success",
  "exitCode": 0,
  "batchId": null,
  "succeeded": 1,
  "failed": 0,
  "remaining": 0,
  "skippedCompleted": 0,
  "deleted": 0,
  "results": [{
    "id": "完整任务UUID",
    "taskId": "完整任务UUID",
    "batchId": null,
    "ok": true,
    "actualRange": {"startSeconds": 28.023, "endSeconds": 92.023, "durationSeconds": 64},
    "tool": {"source": "bundled", "path": "本机FFmpeg路径", "version": "版本"},
    "warnings": [],
    "resumeCommand": "asoul-cut-cli export --resume 完整任务UUID",
    "result": {
      "title": "标题",
      "bvid": "BV1rR4y157pq",
      "scope": "clip",
      "outputKind": "video",
      "outputPath": "真实成品路径",
      "durationSeconds": 64,
      "sourceBytes": 123456,
      "mediaDescription": "实际画质和编码"
    }
  }]
}
```

full 的 actualRange 为 null；字幕/弹幕、跳过 completed 的 tool 为 null。
有成功伴随文件时 result 才有 subtitlePath/subtitleLabel、
danmakuXmlPath/danmakuAssPath；有伴随警告才有 companionWarnings。
单项失败为 id、taskId、batchId、ok:false、error、resumeCommand。
batch 顶层另有 resumeCommand；status 可为 success/partial/failed/cancelled。

tasks list 为 total、page、limit、items 加公共字段；rm/clean 为 results、
succeeded、failed、remaining、deleted、skippedAlive、includeOutput 加公共字段。
删除成功项为 id、ok:true、workspaceRemoved、outputRemoved；
失败项为 id、ok:false、error。

### stderr 事件

每行独立 JSON，公共字段 v:1、seq（从 1 递增）、type。不是最终文档数组。

| type | 字段与注意事项 |
| --- | --- |
| `batch` | batchId、resumeCommand；批次先行事件 |
| `taskIdentity` | taskId、batchId、index（从 0）、resumeCommand；预先输出所有任务身份 |
| `boundary` | taskId、batchId、requested、actual、snapped；准备阶段，仅新建视频切片计划 |
| `taskStart` | taskId、batchId、outputDirectory、range、durationSeconds（计划值） |
| `tool` | taskId、batchId、source、path、version |
| `progress` | taskId、batchId、stage、message、downloadedBytes、totalBytes、bytesPerSecond、etaSeconds |
| `warning` | message；可能没有任务 ID |
| `aborted` | message、reason:"signal"；等待安全收尾 |
| `login` | status、message、requiresHuman、qrFile、expiresInSeconds，可有 user |

progress 的不适用数值为 null，阶段为 preparing/indexing/downloading/processing/
verifying/completed。处理速度/ETA 可为空，阶段也可能重复（例如生成伴随文件时回到
downloading），不保证输出所有阶段。心跳和卡片写盘节流独立于 stderr 事件，
不要依赖严格每秒一行。completed 事件也不能代替最终 JSON。
completed 恢复跳过项不重新产生 taskStart/tool/boundary。
resolve 的合集加载只有人类模式提示，`--json` 下 stderr 静默。

## 退出码与排障

| 码 | 类别 / 常见 kind |
| --- | --- |
| 0 | 成功，可能含跳过、已删除批次项或伴随警告 |
| 1 | 通用失败，如 TRACK_UNAVAILABLE、SUBTITLE_UNAVAILABLE、EMPTY_SUBTITLE、OUTPUT_COLLISION、NOT_FOUND、磁盘/权限错误 |
| 2 | INVALID_ARGUMENT、INVALID_SOURCE、INVALID_RECIPE、DISCLAIMER_REQUIRED |
| 3 | NOT_LOGGED_IN |
| 4 | RATE_LIMITED、NETWORK_ERROR、HTTP_ERROR、DOWNLOAD_FAILED |
| 5 | TOOL_*、MEDIA_FAILED |
| 6 | TASK_BUSY、BUSY |
| 130 | CANCELLED / Ctrl+C |

排障依据具体 kind/message。4 不自动等于限流，5 不自动等于 ffprobe 缺失，
2 不自动等于声明未接受。不要为修复某一错误自动切换账号、接受声明、
删除卡片、启用回退或取消用户明确要求的严格边界。

大文件失败先保存任务 ID 与恢复命令，修正原因后续传，避免重复新建整段下载。
媒体格式/工具错误检查 tool 信息和完整绿色包；B 站权限错误检查账号和真实轨道。
路径、空间、重名问题分别修正，不能用内部状态文件改写掩盖错误。
