---
name: asoul-cut-cli
description: Download Bilibili videos, audio, subtitles and danmaku with the local CLI on Windows/macOS. Use for B站/BV downloads, clips, multi-part or collection batches, login and task recovery.
metadata:
  product: asoul-cut-desktop
  version: '__ASOUL_CUT_VERSION__'
  cliPath: '__ASOUL_CUT_CLI_PATH__'
---

# asoul-cut-cli

通过 AI 工具的命令执行能力在后台调用本机 CLI，完成解析、下载和任务恢复；
默认不打开桌面应用或独立终端窗口，也不要求用户管理终端。
登录凭据与桌面端共享，保存在系统凭据库。按下述流程完成用户请求，
根据最终 JSON 和实际文件交付结果。

## 先明确视频切片的时间限制

**视频切片可能比用户指定的时间更早开始、更晚结束，不能承诺精确到秒或逐帧。**

- 视频采用 DASH/sidx 分段下载与 FFmpeg stream copy，不重编码，因此切点受源视频
  的关键帧分段边界限制。默认开始向前、结束向后吸附到合法边界；偏差取决于源分段，
  不能假定固定为 1 秒或 2 秒。超出原片时长的请求会报错。
  首个 sidx 边界可能为正数（例如 0.023 秒），请求从 0 秒开始时会采用该边界，
  因此起点也可能略晚于请求；不要承诺所有场景都向外扩大。
- `--strict-boundaries` 是**拒绝不合法切点**的校验开关。它不启用精确剪辑，
  不会在下载后补切，也不能消除媒体包、时间戳或播放器造成的显示差异。
- 执行前简短告知用户“视频会按可用边界截取，实际起止可能有偏差”，随后继续。
  普通下载请求不需要因此额外询问。用户明确要求精确起止时，先说明 CLI 的限制；
  需要另行重编码处理才能尝试满足，不能用该开关冒充精确模式。
- 读取 `boundary.requested` / `boundary.actual` 与成功项的 `actualRange`。
  交付时报告**请求区间、实际采用区间及偏差**；不要把请求时间写成实际时间。
  `actualRange` 是导出计划采用的源视频区间，并非对成品逐帧测得的起止。
- 切片文件名默认追加实际区间（配方 `nameWithRange` 默认 true），默认名和自定义名都适用；
  视频切片使用的是 sidx 吸附后的实际区间，不是用户请求的 start/end，因此文件名可直接
  按真实起止理解；关闭用 `--name-with-range false`，或配方写 `nameWithRange:false`。
  例如 `--name "01_开场"`、实际吸附区间为 30–92 秒时，输出
  `01_开场_00m30s-01m32s.mp4`；文件名时间四舍五入到整秒，与界面选择器一致。
- 音频切片不要求视频边界，但 AAC/EC-3 的 stream copy 仍受媒体包粒度影响，
  也不要承诺样本级精度。字幕切片按时间裁切并将时间轴平移到从 0 开始。

需要边界预览、严格模式或成品核验时，读取
[完整参考](./references/cli-reference.md) 的“切片时间与核验”。

## 定位入口与选择输出模式

1. 从 frontmatter 的 `metadata.cliPath` 取得本机入口。若为 `asoul-cut-cli`，
   直接调用 PATH 中的命令；若为绝对路径，引用完整路径，PowerShell 使用
   `& "完整路径" 参数`，macOS shell 使用 `"完整路径" 参数`。
2. 若路径仍以 `__ASOUL_` 开头，这是源码母版。先查 PATH 或用户给出的
   绿色包位置；不要执行占位符、猜测用户名、自动安装另一个下载器。
   Windows 入口是包中的 `asoul-cut-cli.exe`，需保留完整绿色包；macOS 入口在
   `.app/Contents/MacOS/asoul-cut-cli`，模板内嵌于程序，FFmpeg 随 `.app` 移动。
   若副本的绝对路径已失效，查 PATH 或用户提供的新位置；移动应用后重新配置终端入口，
   并用新位置的 CLI 或应用设置页重新导出 skill。
3. 同一会话首次使用该入口时执行 `--version`；`metadata.version` 是实际版本号时再比较，
   源码占位符或缺少版本时不推断已安装版本。版本不对应按下面“版本核对与更新”处理；
   当前二进制的子命令 `--help` 优先于旧说明。帮助、版本不用登录，不支持 JSON 模式。
4. 短命令用 `--json`；长导出用 `--json-events`。两者互斥。
   stdout 为**单份最终 JSON**，stderr 为事件；不要合并两个流解析。
   `auth login --json` 是例外，它也会在 stderr 输出扫码事件。
5. 输出目录用用户指定目录，否则沿用 CLI 默认目录。传入明确路径并按平台引用；
   相对路径基于进程工作目录，CLI 不展开字面量 `~` 或环境变量字符串。

以下示例假定入口已在 PATH；执行时替换 BV、路径、ID，不能照抄示例轨道或任务 ID。

## 版本核对与更新

- `metadata.version` 是生成本副本的应用/CLI 版本，`metadata.cliPath` 是调用入口。
  比较时使用已定位的同一可执行文件，避免 PATH 中另一版本的同名命令。
  同一会话记录实际入口、版本及能力检测结果，后续沿用；版本一致时正常执行，
  不为每次下载重新检测或导出。入口变化、用户告知应用已替换，或实际帮助与说明
  不一致时重新核对；同版本号也不保证构建内容完全一致。
- 版本不同不代表所有命令都不兼容，但后续操作以当前 CLI 的帮助和对应 skill 为准。
  查询同一入口的 `skill export --help`，不加 JSON 选项：
  成功返回对应帮助时使用导出能力；只有明确返回“未知命令/子命令”时才判定不支持。
  路径失效时重新定位，权限不足时报告执行限制，超时或其他错误时报告具体原因；
  这些失败不证明旧版不支持，也不能因此直接建议升级。检测未完成时不记录为“不支持”。
  确认支持后执行：

  ```sh
  asoul-cut-cli skill export --output "已有父目录/asoul-cut-cli-skill.zip" --json
  ```

  这是本地说明导出，无需登录、接受下载声明、GUI 或 FFmpeg。父目录须已存在，
  同名 ZIP 不覆盖；选择未使用的文件名。读取结果的 `version`、`cliPath`、
  `outputPath`，确认与刚刚核对的 CLI 一致，再读取 ZIP 中的主说明和所需参考。
- 导出始终提供**当前 CLI 对应版本**；CLI 比副本旧时也使用其匹配说明。
  不自动下载或替换应用，若用户需要新版能力，再建议升级桌面应用并重新导出。
- 已获授权管理当前 skill、且宿主支持更新时，将 ZIP 解压到临时目录，
  保留原副本，核对手工修改后再更新这一个副本。不要扫描其他 Agent 目录、
  替换多个副本或直接删掉用户修改。无法确认修改时交由用户选择如何保留。
  权限或加载方式不支持时，交付 ZIP 并给出导入建议。
- 文件更新不等于本会话已重新加载。按宿主要求刷新技能或新开会话；
  向用户简要报告旧版本、当前版本、是否已更新及是否需要重新加载。
- 同一会话对同一入口最多尝试一次自动更新，不循环导出或替换副本。
  导出成功但更新无权限或无法重新加载时，交付已有 ZIP 并给出导入建议；
  ZIP 未生成时报告原因，不声称已导出。找到新入口、用户更新应用或失败原因
  得到明确修正后，才重新检测或针对性重试。
  skill 更新失败本身不要求停止下载：所需命令和选项经当前 CLI 帮助确认支持，
  且现有说明足以构造调用时继续用户请求；无法确认兼容时只暂停受影响的操作，
  说明缺少的能力或依据。
- 明确确认旧 CLI 不支持 `skill export` 时，使用应用“高级设置 → AI 助手 Skill → 导出 ZIP”；
  旧版应用也没有此入口时，建议升级后导出。首次加载仍由用户按宿主方式导入。

## 用户反馈问题时导出诊断日志

用户报告下载失败、界面异常或崩溃，需要排查时，导出本地诊断日志：

```sh
asoul-cut-cli diagnostics export --output "已有父目录/asoul-cut-diagnostics.txt" --json
```

- 合并导出任务阶段、错误码/消息、前端异常、崩溃与启动环境；关闭或重启应用后
  仍保留最近 3 份滚动日志。
- 无需登录、接受声明、GUI 或 FFmpeg；父目录须已存在，文件名以 `.txt` 结尾，同名不覆盖。
- 读取 `outputPath`、`logDirectory`、`bytes`。日志为空时文件仅含概要与系统信息，
  不能据此断言“没有错误”，应让用户复现后再导一次。
- 直接交付该 txt，不裁剪、不改写内容。其中含视频 ID 与本地路径，但不含账号凭据；
  不要额外索取 Cookie 或登录信息。

## 后台调用与会话管理

- 直接在 AI 工具提供的执行会话中运行 CLI。macOS 不用 `open -a Terminal`、
  AppleScript 等另开终端；Windows 不用 `start`、默认弹窗的 `Start-Process`
  或 `cmd /k` 另开窗口，不添加 `pause`、等待按键或保持窗口的包装命令。
  调用工具有隐藏窗口选项时使用它；工具内部执行面板是否显示由宿主控制，
  不承诺 skill 能隐藏该面板。用户明确要求手动终端操作时才切换到该方式。
- 长下载使用工具原生的后台执行和进程跟踪能力，保存会话/命令 ID，
  后续读取同一进程的输出与退出状态。不要因一次工具等待结束、暂时没有输出
  或下载较慢而关闭会话、停止进程或重新启动相同下载。
- AI 负责监控和收尾，向用户简要报告进度与最终文件。扫码时展示二维码图片，
  不要求用户打开终端查看。正常完成后 CLI 自行退出；核对最终 JSON、退出码和
  成品后，若工具支持，释放本次创建且已空闲的执行会话。
- 不关闭用户原有终端或仍运行的会话，不把释放会话当作任务清理。
  下载成品、任务卡片与断点仍按原有规则保留；不为收尾执行 `tasks clean`。
- 隐藏窗口不等于具备安全取消能力。按用户要求中断时，使用调用工具确实支持的
  SIGINT/Ctrl+C，并等待收尾；工具只支持强杀时明确说明限制，
  不声称“停止进程”或关闭终端已安全暂停，也不要求用户日常手动收尾。

## 执行流程

### 1. 检查声明与登录

```sh
asoul-cut-cli auth status --json
```

- `exitCode:0` 且 `loggedIn:true`：继续。
- `DISCLAIMER_REQUIRED` / 退出码 2：让用户阅读并确认软件声明，或在 GUI 接受。
  仅在用户已同意后，对原命令追加 `--accept-disclaimer`，它会持久保存同意状态。
  声明条款见完整参考；不能把接受开关无条件加到所有示例。
- `NOT_LOGGED_IN` / 退出码 3：执行下面的扫码登录；网络错误不等于未登录，
  不要用换号解决网络错误。
- resolve/export 默认需要有效登录。只有 resolve 支持显式
  `--allow-anonymous`，仅适合用户接受低清晰度、字幕可能缺失的元数据查询；
  export 没有匿名下载开关。

### 2. 必要时引导扫码

```sh
asoul-cut-cli auth login --json
```

保持登录进程运行并读取 stderr 的 `login` 事件。看到非空 `qrFile` 后打开该 PNG
展示给用户，请用户用**哔哩哔哩手机 App 扫码并确认**。也可用
`--qr-file "绝对路径/login.png"` 控制图片位置；未指定时生成在应用缓存的 `temp` 目录。
二维码载荷不能当作桌面浏览器登录链接。

`waiting` 表示等待扫码，`scanned` 仍需手机确认，`confirmed` 后以 stdout 的
`loggedIn:true` 和退出码 0 为成功依据。约 180 秒过期；过期后重启登录。
不要等最终 stdout 才显示二维码，否则会错过扫码窗口。

已有有效登录时 `auth login` 直接返回当前用户。仅在用户要求换号时用
`auth login --force`，它会先清除旧登录；`auth logout` 为离线、幂等退出。
不要索取或保存 Cookie。

### 3. 解析来源与真实轨道

```sh
asoul-cut-cli resolve "BV1rR4y157pq" --json
```

- 视频默认解析链接 `p` 指定的 P，否则 P1；时间从**该 P 的开头**算起。
  `--page` / `-P` 覆盖链接中的 P；链接中的 `t` 不会成为切片起点。
- 全部分 P 用 `--all-parts`。顶层 `parts` 列出分 P；只有 `resolvedParts`
  中的条目带可用视频、音频、字幕清单。
- 合集先 resolve 合集 URL，按 `collection.entries` 的顺序生成配方；
  **不能把合集 URL 直接交给 export，也没有 `export --all-parts`。**
  合集条目不是分 P，要下载全部 P 时继续展开各视频的 `parts`。
- 从当前 P 的 `catalog.qualities[].id`、`catalog.audioTracks[].id`、
  `catalog.subtitles[].id/language` 取得目标值。不要猜字幕 ID 或把语言代码当 ID。
  `qualityId` 是画质 qn，同 qn 可能有不同编码；音轨 ID 精确选择只在配方中提供。
- `recipeCandidate` 可作为视频配方基础，检查 `matchWarnings` / `matchError`。
  它根据 GUI 画质偏好生成；快捷 export 默认是 video、H.264、AAC、无高度上限、
  允许回退，两者不一定选中同一轨道。要采用候选轨道就提交候选配方。
- 用户要求“必须 4K/FLAC/指定编码”时，先确认清单存在，并禁用回退：
  快捷命令加 `--no-fallback`，配方用 `allowFallback:false`。这些选项选择源轨道，
  不负责升采样、补画质或把 AAC 变成 Hi-Res。

### 4. 构造单任务或批量导出

| 用户意图 | 做法 |
| --- | --- |
| 整段视频 / 指定 P | `export "BV或视频URL" --full [-P N]` |
| 视频或音频片段 | `export "BV或视频URL" -k video或audio --start T --end T` |
| 仅音频 | `export "BV或视频URL" -k audio` |
| 仅视频画面（不要音频） | `export "BV或视频URL" --no-audio`，配方用 `noAudio:true` |
| 仅现有字幕 | `-k subtitle` 并显式给真实 `--subtitle-id` 或 `--subtitle-lang` |
| 仅弹幕（完整或切片） | `-k danmaku`，可加 `--start T --end T`；同时生成 XML + ASS |
| 媒体同时带字幕 / 弹幕 | 同一次 export 加 `--with-subtitle` / `--with-danmaku` |
| 多个片段、全部 P、合集 | 生成 camelCase JSON 对象数组，再 `export --recipe-file "plan.json"` |

```sh
asoul-cut-cli export "BV1rR4y157pq" --full --out "./downloads" --json-events
asoul-cut-cli export "BV1rR4y157pq" --start 00:30 --end 01:30 --with-subtitle --json-events
asoul-cut-cli export "BV1rR4y157pq" -k audio --audio-codec aac --json-events
asoul-cut-cli export "BV1rR4y157pq" --no-audio --json-events
asoul-cut-cli export --recipe-file "./plan.json" --json-events
```

视频片段示例使用自动吸附，不表示恰好截取 30–90 秒。时间支持秒数、
`MM:SS`、`HH:MM:SS`，秒可带小数；片段至少 0.1 秒，不能超出选中 P 时长。

媒体与字幕/弹幕尽量在**同一任务**导出：伴随文件跟随同一实际计划区间，
并裁切/平移时间轴。按原请求时间另外导出字幕，会与吸附后的视频错位。
字幕为外置同名 `.srt`，弹幕为 `.xml` + `.ass`，不烧录进视频；
独立弹幕用 `kind:danmaku`，不需要选轨或 FFmpeg；空范围会报 `EMPTY_DANMAKU`，
不作为伴随警告后成功。仍不提供历史弹幕。

配方文件为 UTF-8 严格 JSON，单对象或 1–1000 项数组，最多 4 MiB。字段表见完整参考；
可从[配方示例](./examples/recipe.example.json)修改，先替换来源并核对时长与轨道。
数组只串行执行；命令行 `--out` / `--name` 会覆盖每项。配方模式不能另加
时间、选轨、伴随开关；这些值须写进配方。省略无用字段，别写 `null`。

用户一次要求下载多个视频或片段时，优先按请求顺序构造配方数组，
用一次 `export --recipe-file` 跟踪整批；不要为每个视频另开终端窗口。

默认用包内 FFmpeg。仅在用户要求或已确认内置工具问题时用
`--ffmpeg-source system`，它固定 PATH 中的 FFmpeg、不回退；纯字幕/弹幕不用 FFmpeg。
不支持自定义 FFmpeg 路径、任意 FFmpeg 参数或 MP3/WAV 转换开关。

### 5. 监控并核对交付

长导出保留进程，分别读取 stdout/stderr；工具能分别读取两个流时直接使用，
需要重定向时将最终结果与事件保存到不同文件，保留实际 CLI 退出码。
记录 `taskIdentity.taskId`、批次 `batchId` 及 `resumeCommand`，
按 `taskId` 对应进度和边界事件。准备阶段可能没有下载速度，不以此判断卡死。

正常完成后逐项检查：

1. 进程退出码与最终 JSON 的 `status`、`results[].ok`、失败和剩余计数。
2. 成功项的 `result.outputPath` 真实存在且非空；使用返回路径，不能猜扩展名或名称。
3. `warnings` 中是否有选轨回退、附带字幕跳过；
   `result.companionWarnings` 中是否有伴随导出失败。退出码 0 不代表每个伴随文件成功。
4. 用户需要的 `subtitlePath` / `danmakuXmlPath` / `danmakuAssPath` 是否存在。
5. 视频切片读取 `actualRange`，报告请求与采用区间。正式包的
   `result.durationSeconds` 是计划时长，不能声称已用它验证成品精度。
   精度敏感时用可用的 ffprobe 检查成品，并检查起止画面/音频；仅总时长吻合不证明切点准确。

交付内容应含文件链接、实际媒体格式/回退、切片时间偏差和确实缺失的伴随产物。
批量部分完成时列清成功、失败、剩余及续跑入口，不把整批报成成功。

## 中断、恢复与清理

- 停止当前导出用一次 SIGINT/Ctrl+C，并等 IO/媒体进程收尾；通常当前任务落为
  `paused`，退出 130。不要把 SIGTERM、强杀或工具的“停止进程”当作安全暂停。
  3 秒内第二次 Ctrl+C 会直接强退，可能没有最终 JSON。
- 续传用事件返回的完整 UUID：`export --resume "任务UUID" --json-events`；
  整批用 `export --resume-batch "批次UUID" --json-events`。调用时仍替换成本机入口。
  恢复只能附加工具来源、输出模式和声明开关，不能覆盖时间、轨道、文件名或输出目录。
- 用 `tasks list --json` 查卡片；只查 `--status paused` 会漏掉崩溃后仍为
  `running` 的记录。`alive` 是约 30 秒心跳投影，实际抢占受 OS 锁保护；
  收到 `TASK_BUSY` 时停止重复抢占，不删除锁文件。
- 已完成项恢复返回 `skippedCompleted:true`，不会重新核验文件或补导缺失字幕。
  若成品被移动/删除或要改变参数，需要新建导出；不要修改内部卡片或检查点。
- `--resume-batch` 跳过 completed 与已删除卡片。登录、网络错误或取消会停止后续项；
  其他单项错误通常记录后继续。查看 `remaining` 并保留续跑命令。
- `tasks rm "完整UUID" --json` 删除指定卡片和临时工作区，默认保留成品。
  **`tasks clean` 清理全部非存活卡片，包括 pending、paused、failed 和 completed，
  会丢失断点与续传入口。** 仅在用户明确要求广泛清理时使用。
- `--include-output` 还删除记录的**主成品**（独立弹幕为 XML + ASS），不会自动删除媒体伴随的外置 SRT/XML/ASS。
  仅在用户要求删除成品时添加；不要用清理命令解决一般下载故障。

## 按错误采取下一步

| 退出码 / 关键错误 | 下一步 |
| --- | --- |
| 2 `DISCLAIMER_REQUIRED` | 用户确认声明后再执行 |
| 2 参数/配方/切点错误 | 查字段、P 时长与边界；严格模式失败不能悄悄改为吸附 |
| 3 `NOT_LOGGED_IN` | 扫码登录后恢复原任务 |
| 4 网络/限流 | 报告原因，恢复同一任务；避免并行重试和密集解析 |
| 5 `TOOL_*` / `MEDIA_FAILED` | 查完整绿色包、工具来源与兼容性 |
| 6 `TASK_BUSY` / `BUSY` | 查对应进程，等待结束或按用户要求安全停止 |
| 1 `TRACK_UNAVAILABLE` | 查真实清单、账号权限与回退要求；不绕过大会员限制 |
| 1 `SUBTITLE_UNAVAILABLE` / `EMPTY_SUBTITLE` | 核对字幕轨与片段内是否有内容 |
| 1 `OUTPUT_COLLISION` | 保留已有文件，用新名称或目录重新导出 |
| 130 | 查卡片后恢复，不能报为已完成 |

需要全量参数、协议、配方约束、支持的合集 URL 或其他错误时读取
[完整参考](./references/cli-reference.md)。仅支持 UP 上传的普通视频、分 P 与合集；
AV-only、未展开的 b23 短链、番剧/影视/课堂、直播接口、FLV 不在此 CLI 能力内。
