# macOS CLI 验证与 PATH 使用

本指南对应仓库根的 `pnpm verify:cli`，参考 Windows 的回归脚本补齐 macOS 入口。
默认验证仓库现有绿色包，覆盖公共命令契约、短片段导出、任务清理、忙拒绝、
批次取消与恢复。真实下载请在 macOS「终端」执行，避免本轮 Agent 沙盒的目录写入限制。

## 直接执行

1. 打开桌面应用，确认已接受软件声明且账号已登录。
2. 退出桌面应用及其他正在运行的 CLI；测试期间保持退出。
3. 在仓库根运行：

```bash
pnpm verify:cli
```

无需先把 `asoul-cut-cli` 加入 PATH。脚本依次查找仓库包内 CLI、
`/Applications/A-SOUL Cut.app` 内的 CLI、默认 Cargo debug 产物、PATH 中的 CLI，
并在开头打印实际使用的完整路径。

从任意目录也可运行：

```bash
pnpm --dir "/path/to/asoul-cut" verify:cli
```

也可以直接调用 shell 入口；依赖 Node >=18，无需 jq、Python 或 GNU 工具：

```bash
bash "/path/to/asoul-cut/tooling/scripts/cli-verify/cli-verify.sh"
```

默认使用 `BV1rR4y157pq` P2，FFmpeg 来源为 `bundled`。账号权限、样本轨道、
网络速度会影响结果；媒体阶段的忙拒绝用例会启动整段视频下载，观察后主动取消，
其余导出主要使用短片段。脚本不自动接受声明、不扫码、不注销账号。

## 分阶段与指定二进制

```bash
pnpm verify:cli --phase offline   # 帮助/版本/早期非法参数/Skill ZIP，不读账号或应用数据，不联网
pnpm verify:cli --phase contract  # 上述检查 + 在线解析、列表/删除参数、缺少系统工具
pnpm verify:cli --phase media     # 媒体/伴随、完整与切片字幕/弹幕、rm/clean、忙拒绝、严格边界
pnpm verify:cli --phase cancel    # 六项短音频批次：取消退出 130，再 resume-batch
```

`all` 为默认，包含后三个阶段。Windows 使用 `-Phase`；Mac 推荐 `--phase`，
也兼容 `-Cli`、`-Bvid`、`-Page`、`-Phase` 这些 Windows 参数名称。

只验证这次新增的 Skill ZIP 导出，两平台使用同一组用例：

```bash
pnpm verify:cli --phase skill --cli "/实际路径/asoul-cut-cli"
# Windows：
pnpm verify:cli -Phase skill -Cli "D:\应用目录\asoul-cut-cli.exe"
```

此阶段无需登录、接受声明、退出 GUI 或准备 FFmpeg，需明确指定待测 CLI，
不读取或隔离应用任务目录。检查帮助、缺参/非法扩展名/多余参数/重复参数及
不适用开关、人读与 JSON 输出、同名不覆盖和失败临时文件清理、父目录缺失。
套件将 CLI 复制到含空格/中文/引号的测试目录，清空子进程 PATH 后导出，
核对 ZIP 三文件结构、版本与实际 `--version` 一致、入口指向真实 CLI、
metadata 转义与主说明相对引用；macOS 另测符号链接调用。
结果并入 `all/contract` 报告，Mac `offline` 也包含它；独立阶段默认仍写
`apps/desktop-tauri/.tmp/cli-verify/<时间戳-PID>/`，可用 `--out <目录>` 更改。

指定分发包内的原生 CLI：

```bash
pnpm verify:cli --cli "/path/to/asoul-cut/apps/desktop-tauri/release/artifacts/darwin-universal/asoul-cut-mac-universal/A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli"
```

应用已拖入“应用程序”时，指定包内 CLI：

```bash
pnpm verify:cli --cli "/Applications/A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli"
```

本轮已构建的当前源码 CLI 也可直接测：

```bash
pnpm verify:cli --cli "/tmp/asoul-cli-skill-target/debug/asoul-cut-cli"
```

该 `/tmp` 产物是临时文件；默认绿色包不会自动随源码修改更新。同版本号不保证代码一致。
以后需要测试新源码时，先在仓库根构建并显式指定产物：

```bash
cargo build --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml -p asoul-cut-cli
pnpm verify:cli --cli "./apps/desktop-tauri/src-tauri/target/debug/asoul-cut-cli"
```

若自行设置过 `CARGO_TARGET_DIR`，请将 `--cli` 改成实际构建路径。

替换样本或探测工具：

```bash
pnpm verify:cli --bvid BV1xx411c7mD --page 1 --phase media
pnpm verify:cli --phase media --ffprobe "/opt/homebrew/bin/ffprobe"
```

在线样本要求指定分 P 至少 10 秒。没有字幕轨或所选范围为空时相应用例标记 `SKIP`；
没有可观察的取消/存活窗口则标记 `BLOCKED`，不会当作通过。
`ffprobe` 优先使用 PATH 中的工具，否则使用仓库 vendor；它不要求随绿色包分发。
`--ffmpeg-source system` 可选择系统 FFmpeg，需要该工具在 PATH 中。

文本用例包含独立字幕完整/切片 SRT，以及独立弹幕完整/切片 XML + ASS。
默认切片范围 27–95 秒，短样本缩短为非零起点到分 P 内的有效范围。
字幕对照完整 SRT 核对筛选、边缘裁剪和时间归零；弹幕对照当前池共有 ID 检查筛选和平移，
同时核对 XML/ASS 结构与双文件路径。ASS 的防重叠排布会减少条数，5/8 秒显示尾部可以
越过切片末端；这两项不作为失败条件。
文本子进程使用空 PATH 和 `--ffmpeg-source system`，要求结果不含工具信息，
确认无需 FFmpeg。独立弹幕另外核对 `sourceBytes=0`、默认 clean 保留两份文件，
`rm/clean --include-output` 同时删除 XML、ASS 和任务卡片。
Windows 的 `-Phase media` 使用同一套[文本成品核验](../tooling/scripts/cli-verify/cli-verify-text.cjs)。

## 结果、隔离与中断

日志、报告和保留的成品输出到：

```text
apps/desktop-tauri/.tmp/cli-verify/<UTC时间戳-PID>/
├── report.md / report.json
├── logs/        # 每次 CLI 的参数、stdout、stderr，媒体 ffprobe 结果
└── out/         # 测试成品；include-output 用例会主动删除对应成品
```

退出码：`0` 已执行用例通过（仍可能有 `SKIP`），`1` 用例失败/受阻或恢复失败，
`2` 预检/执行中止，`130` 用户取消。以报告逐项状态为准。

在线阶段会先检查 GUI/CLI 进程、取得验证锁、核对登录及样本，再把原
`~/Library/Application Support/com.asoulcut.desktop.tauri/cli-tasks` 整体改名为
`cli-tasks.bak-<时间戳-PID>`，使用新目录运行测试。
结束时将测试目录同盘改名为 `cli-tasks.verify-<时间戳-PID>`，再恢复原记录。
脚本不递归删除这些任务目录或 guard；任务清理由公共 CLI 在隔离后的目录执行。
现有凭据和 GUI 任务不属于测试清理范围。

按一次 Ctrl+C 后等待脚本收尾即可。脚本给自己启动的 CLI 一次 SIGINT，
等待其写入暂停终态；批次取消用例会自动执行取消与续传，通常不需手动按键。
若进程异常、被强杀或无法确认收尾，自动恢复可能无法完成。
此时先退出所有相关进程，再按报告中的 `backup`、`testTaskSnapshot` 路径核对：
保留原备份，归档本次测试目录，恢复原目录。确认没有验证进程后才处理遗留的
`cli-verify.lock`；不要删除任务自身的 `.guard` 来解锁。

**切片时间核验：**视频会向外吸附到媒体分段边界，请求 0–5 秒不保证产物就是
精确 5 秒。报告分别记录请求范围、实际计划范围与 ffprobe 总时长。
首个 sidx 时间可能是正数；请求从 0 秒开始时可能采用 0.023 秒等首个可用边界，
因此不能假设开始时间一定提前。实际计划区间及 `durationSeconds` 不是逐帧精度证据，
仍需播放核对起止内容。

## Mac 的环境变量如何配置

Windows 与 macOS 都使用 `PATH` 告诉终端“去哪些目录找命令”。
本项目 Windows 配置会把绿色包目录追加到用户 PATH；
Mac 配置会在常用命令目录放一个指向 `.app/Contents/MacOS/asoul-cut-cli` 的符号链接。
新版 `.app` 内含 CLI 和 FFmpeg，skill 模板编译进程序，可以单独拖入“应用程序”，不依赖解压目录。
Mac 分发目录只保留 `.app`，不再附带包外 wrapper 或重复的 skills。

在 GUI 设置页使用命令行入口的一键配置：

- Apple Silicon 优先 `/opt/homebrew/bin`，Intel 优先 `/usr/local/bin`，也会尝试另一个目录。
- 常用目录不可写时，回退到 `~/.local/bin`，界面会提示将它加入 PATH。
- 一键配置不会自动修改 `~/.zprofile`；常用目录也必须已在当前终端 PATH 中才可按命令名调用。

仅在需要补充相应目录时，当前终端执行：

```bash
export PATH="$HOME/.local/bin:$PATH"
command -v asoul-cut-cli
asoul-cut-cli --version
```

要让默认 macOS Terminal 的新终端持续生效，将同一行
`export PATH="$HOME/.local/bin:$PATH"` 加入 `~/.zprofile`，然后新开终端。
如果使用非登录的交互式 zsh，按该终端配置放入 `~/.zshrc`。
如果界面实际配置到 `/opt/homebrew/bin` 或 `/usr/local/bin`，
而该目录不在 PATH 中，就把上述命令中的目录换成实际目录。
移动 `.app` 后需在新位置启动应用，再重新配置链接。
此前安装的 skill 若写入旧绝对路径，需从设置页或新位置的 CLI 重新导出，
再按 AI 工具的方式更新/加载；设置页不再管理各工具的安装目录。
CLI 导出无需登录或接受下载声明，也不读写应用数据目录：

```bash
asoul-cut-cli skill export --output "./asoul-cut-cli-skill.zip" --json
```

输出父目录须已存在，同名 ZIP 不覆盖。结果的 `version` 是当前 CLI 版本，
`cliPath` 是当前真实可执行文件入口，`outputPath` 是 ZIP 路径。
旧包不会因移动或重新配置自动补入缺失资源，需要用修复后的完整 `.app` 替换。

完全不配置 PATH 也可以使用完整路径：

```bash
"/Applications/A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli" auth status --json
```

PATH 只负责找命令。此前 `Permission denied` 发生在 Agent 沙盒写入应用数据/缓存时，
与 PATH 无关；使用正常系统终端复验，不需要为了 PATH 使用 sudo 或授予全面磁盘访问。
若普通终端仍报 IO 错误，保留日志后核对实际目录权限，不把它归类为“命令找不到”。

## 本轮已验证范围

新增文本回归后：当前源码 CLI 的离线契约 39 项通过（原 35 项 + 独立字幕/弹幕附带项互斥 4 项）。
Node/bash 语法已检查；新增真实字幕/弹幕导出及双文件清理尚未在两平台运行，
当前 Mac 没有 PowerShell，Windows 脚本运行与语法解析待 Windows 终端复验。
共用文本核验用自制文件完成 9 项检查：完整/切片成品、错误时间与工具信息拒绝、缺失 ASS 拒绝、
空文本返回跳过状态；这些样本检查不代表真实在线导出已通过。
需要先构建最新 CLI，或显式指定当前源码二进制；历史绿色包不包含新增独立弹幕能力。

2026-10-31：新脚本的 Node/bash 语法、帮助入口通过；`--phase offline`
实际执行 35 项通过、0 失败、0 跳过。
临时目录与本地子进程模拟验证了原记录恢复、原目录不存在时恢复、异常时保留备份、
仅发送一次 SIGINT 并正常退出 130。模拟未操作真实应用数据目录。

用户随后在正常终端完成整轮：原始 51 项通过、视频边界断言 1 项失败。
视频实际导出成功，请求 0–5 秒采用 0.023–5.023 秒，容器实测 5.015329 秒。
脚本已修正“首个边界必须从 0 开始”的错误假设，原日志/成品复验通过；
附带字幕因所选范围没有内容跳过。账号、短片段、任务清理、取消及批次续传已完成本轮验证，
无需为断言修正重复整轮；完整媒体、GUI 与其他平台的待验范围见
[迁移进度](./桌面端内核下沉与CLI迁移进度.md)。当次临时测试报告未随仓库保留。
