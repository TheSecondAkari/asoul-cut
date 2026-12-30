# A-SOUL Cut Tauri

桌面端唯一实现（Tauri 2 + React）。HTTP/文件/凭据使用 Rust，
媒体处理使用受控 FFmpeg。当前剩余发布前实机验收；编译通过不代表真实链路已通过。
早期 Neutralino 实现已移除，历史见 `.trae/specs/desktop-tauri-migration/`。
目录边界见 [AGENTS.md](./AGENTS.md)。

## Task 0 结论

2026-09-24 已在 Windows 11 真机完成门禁验证，自绘标题栏方案通过，正式迁移采用
Windows `custom` 模式。`native` 原生标题栏继续作为人工对照和最终回退方案，
`compat` 模式用于旧版 WebView2 Runtime 的自动降级。

Windows 10 的 `compat` 路径和不同 WebView2 Runtime 版本组合留到发布前抽样验证，
不阻塞后续业务迁移。

## 模式

- macOS：始终使用系统标题栏。
- Windows 默认：无边框自绘标题栏，Rust `WM_NCHITTEST` 负责 8 向缩放、
  标题栏拖动和 `HTMAXBUTTON`。
- Windows 回退：设置 `ASOUL_TAURI_NATIVE_FRAME=1`，使用 Tauri 原生标题栏。

自绘模式的三个窗口按钮宽度和标题栏高度是前后端契约。修改
`src/ui/components/layout/TitleBar/index.css` 中的 `.window-controls` 或 `.titlebar` 时，必须同步修改
`src-tauri/src/windows_frame.rs` 的 DIP 常量。

## macOS 快速验证

```bash
export PATH="$HOME/.cargo/bin:$PATH"
pnpm install --frozen-lockfile
rustup target add --toolchain 1.98.1 x86_64-apple-darwin
pnpm check:desktop
pnpm dev:desktop
pnpm build:desktop
```

macOS 应按 [验收策略](../../.trae/specs/desktop-tauri-migration/acceptance.md)
验证核心链路；它不能替代 Windows 真机验收。GUI 必须在本机终端运行，
受限 agent 环境的 WebKit 写入错误不能作为产品行为结论。

## 绿色包与更新机制

仓库根 `pnpm build:desktop` 在 Mac 生成 universal `.app`/zip，在 Windows x64
生成 exe/zip；输出在本应用 `release/artifacts/<平台>/`。同目录有
`SHA256SUMS.txt` 和构建元数据。Mac 的 FFmpeg 与 app 使用免费 ad-hoc 签名，
不含 Developer ID 签名或公证；Windows 包随附 WebView2 bootstrapper。

### 用户侧如何更新

- **只检查、提示，不自动替换文件**：启动后异步检查一次（距上次成功满 5 天才联网），
  设置页另有“检查更新”手动入口；无网/失败一律静默，下次启动重试。
- 版本清单是 Gitee 公开仓库 `TheSecondAkari/asoul-cut-desktop-info` 的
  `update-tauri.json`（raw 地址，仅 HTTPS，主机限定 gitee.com/
  raw.giteeusercontent.com），必须含 `"channel": "tauri"`；macOS 按
  darwin-x64/arm64 选键、缺失回退 universal（下载地址与 SHA256 同键回退），
  Windows 不回退 Mac 包。实现见 `src/services/updates/`。
- 发现新版本后入口亮红点并弹通知；点“去下载”由**系统浏览器**打开对应平台
  zip。安装方式：Windows 解压后用新目录覆盖旧目录（绿色免安装）；macOS 解压
  后把 `A-SOUL Cut.app` 拖入“应用程序”覆盖。
- 未做代码签名/公证：Windows 首次运行可能出现 SmartScreen 提示，macOS 打开
  可能被 Gatekeeper 拦截，均需手动选择信任；可用发布页附件的 `SHA256SUMS.txt`
  核对压缩包哈希。
- 版本号唯一来源是 [package.json](./package.json)；检查不使用凭据、不收集设备信息。

### 开发者如何发版（CI 一键）

日常发版不需要本机编译，全部在 GitHub Actions 双平台云主机完成：

1. 位于最新 `master`、工作区干净。改 `package.json` 的 `version`（x.y.z，递增）。
2. 编辑应用根目录的 [release_notes.json](./release_notes.json)（`releaseNotes` 为用户可见的真实更新说明，非占位，随代码提交；`release/` 整个目录已忽略）。
3. 运行 `pnpm --filter asoul-cut-desktop run sync-version`，自动把
   Cargo.toml/Cargo.lock 同步到同一版本（只改本 crate 版本，依赖版本不动）。
4. 将 package.json、release_notes.json、Cargo.toml、Cargo.lock 四个版本文件
   一起 commit 并 push 到远端 master。
5. 仓库根执行 `pnpm release:desktop:dry` 预演，通过后执行 `pnpm release:desktop`：
   脚本校验四个版本文件一致且已提交、说明非占位、本地与 origin 无同名 tag 后，
   打 annotated tag `tauri-v<version>` 并推送（忘同步时脚本会自动改好并要求先提交，
   不会打出半截 tag）。
6. `.github/workflows/release.yml` 自动在 windows-latest 与 macos-latest
   （后者额外装 x86_64 target 出 universal）并行构建，两份 artifact 汇集到
   ubuntu 发布机：先发布主仓库 GitHub Release（双 zip + `SHA256SUMS.txt`），
   再经 `tooling/scripts/tauri/release.cjs` 调 Gitee API 同步桌面端：
   建 Release（tag `tauri-v<version>`）→ 传双 zip → 最后写
   `update-tauri.json`。任一平台失败或双包未传完，清单不会更新。Gitee 发布步骤
   允许失败（海外 runner 上传偶发超时），失败时需按发布文档 6.6 用
   `pnpm release:desktop:local --replace` 本地兜底补发。
7. 发布后抽查 GitHub Release 附件、Gitee 双附件匿名下载、`update-tauri.json`
   raw 内容、旧客户端更新提示。
8. 前置：GitHub 仓库 Settings → Secrets 配置 `ASOUL_GITEE_TOKEN`（Gitee 私人
   令牌，projects 权限）。手动预演在 Actions 页对 release-tauri 点
   Run workflow（workflow_dispatch，只构建+dry-run，不碰 Gitee）。

完整发版手册（关注点、Git 状态要求、CI 期间与失败恢复）见
[版本更新检查方案 6.4 节](../../docs/桌面端版本更新检查方案.md)。

无 CI 时的本机兜底流程（两台原生主机各自 `pnpm build:desktop` 后汇集产物，
带 `ASOUL_GITEE_TOKEN` 跑 release）与完整风险清单，见
[版本更新检查方案](../../docs/桌面端版本更新检查方案.md)；命令与目录边界见
[AGENTS.md](./AGENTS.md)。

### CI 计费额度与用量排查

GitHub Actions 私有仓按**账号**计费，不是按仓库：个人 / 组织 / 企业账号各自
独立，账号名下全部私有仓库共享每月免费额度（Free 计划 2,000 计费分钟，按月
重置）。默认消费上限为 $0，额度用尽后 workflow 会直接停止，不会产生意外扣费。

**计费分钟** = 每个 job 实际运行分钟 × 系统系数后累加：

| Runner         | 系数    | 本 workflow 中的 job   |
| -------------- | ------- | ---------------------- |
| Linux (ubuntu) | ×1      | publish                |
| Windows        | ×2      | build win-x64          |
| macOS          | **×10** | build darwin-universal |

双平台并行只缩短墙钟时间，不省额度；失败与重跑的 job 也按实际运行时间照扣。

实测数据（2026-10-07）：缓存命中的正式发版墙钟约 7 分钟（Win 约 6′、Mac 约
3′、publish 约 2′），折合约 **45 计费分钟**（Mac 占约 30）；冷构建单次约
**150 计费分钟**。当天预演 + 排障若干轮，账号合计消耗约 322 / 2,000 计费分钟。

用量查看入口：

- 账单总览（总额度与重置日）：<https://github.com/settings/billing>
- Actions 明细（可按 SKU / 仓库分组、导出报表）：<https://github.com/settings/billing/usage?query=product:actions>
- 用量告警：Billing → Budgets and alerts

后续在 CI 上再遇到额度或成本问题，按以下顺序排查/优化：

1. **先定位再动手**：到 Usage 页按 SKU、仓库分组确认消耗来源。macOS ×10 是
   绝对大头，重点检查 Mac job 的次数与 rust-cache 是否命中（改 `Cargo.lock`
   或 Rust 版本会触发冷构建，单次成本翻三倍）。
2. **减少无效消耗**：日常验证优先本地 `pnpm check:desktop`；workflow_dispatch
   预演同样跑双平台、同样计费，只在怀疑构建链本身时使用；打 tag 前先跑
   `pnpm release:desktop:dry`，避免推送后才发现门禁不过。
3. **额度趋紧时**：合并发版节奏（攒一批改动发一次）；在 Budgets and alerts
   配阈值告警；长期可考虑接入 self-hosted runner（自有 Mac / Windows 机器不
   消耗计费分钟）。**不要仅为省额度把仓库改公开**——需先评估源码策略。
4. **publish 失败**：在 Actions 运行页用 **Re-run failed jobs** 恢复（只重跑
   失败 job，且同次运行复用已上传 artifact，见方案文档 6.6），不要删 tag 重推，
   那会重新构建双平台并再扣一次全额费用。

## 无头命令行（asoul-cut-cli）

绿色包随附本机无头命令，供脚本与 AI 助手调用，复用 GUI 的登录凭据、下载与
FFmpeg 链路；CLI 是独立原生进程，不启动 GUI/WebView，不做常驻服务。

- Windows：产物根目录下的 `asoul-cut-cli.exe`，独立原生控制台程序。
- macOS：`A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli`，分发目录只放 `.app`，
  不附带包外 wrapper 或重复的 skills。
- 命令面：`auth status/login/logout`、`resolve`、`export`（含配方批量与续传）、
  `tasks list/rm/clean`；支持 `--json`/`--json-events`，输出契约见 CLI 参考手册。
- PATH：设置页"命令行入口 asoul-cut-cli"可一键配置（Windows 写
  `HKCU\\Environment` 的 REG_EXPAND_SZ 用户 PATH 并广播；macOS 在
  /opt/homebrew/bin 或 /usr/local/bin 建符号链接，失败回退 ~/.local/bin）。
  Mac 链接直接指向包内 CLI。应用移动后重新配置入口，常用目录需已在终端 PATH 中。
- AI 集成：设置页"AI 助手集成"把随包 skill 母版（Windows 为
  `skills/asoul-cut-cli/`，Mac 为 `.app/Contents/Resources/skills/asoul-cut-cli/`）
  复制到 `~/.agents`、`~/.claude`、`~/.codex`、`~/.copilot` 的 skills 目录，
  TRAE 走项目级 `.trae/skills`；副本写入本机 CLI 路径与版本，移动包后重新
  安装即可刷新。命令/recipe/事件完整契约见母版
  `skills/asoul-cut-cli/references/cli-reference.md`。
- 手动分发：设置页“导出 ZIP”生成 `asoul-cut-cli-skill.zip`，完整保留
  `asoul-cut-cli/SKILL.md`、`references/` 和 `examples/`，参考资料由 AI 按需读取。
  导出与安装使用相同的版本/CLI 入口替换；换机器后需重新配置，不能沿用旧绝对路径。
- 合规：CLI 与 GUI 共享免责声明确认状态（`desktop-settings-v2`）；未确认时
  拒绝执行，可在 GUI 确认或本次加 `--accept-disclaimer` 落盘。
- 开发态在应用目录运行 `cargo build --manifest-path src-tauri/Cargo.toml -p asoul-cut-cli`，
  然后调用 `src-tauri/target/debug/asoul-cut-cli`（Windows 加 `.exe`），不需要 Vite。

## Windows 准备

1. 安装 Node 18.20.7、pnpm 8.15.9、Rust 1.98.1。
2. 安装 Visual Studio 2022 Build Tools 的“使用 C++ 的桌面开发”和 Windows 10/11 SDK。
3. 确认 WebView2 Runtime 可用。
4. 在仓库根目录执行 `pnpm install --frozen-lockfile`。

## Windows 对照运行

PowerShell 中运行自绘模式：

```powershell
Remove-Item Env:ASOUL_TAURI_NATIVE_FRAME -ErrorAction SilentlyContinue
pnpm dev:desktop
```

运行原生标题栏回退模式：

```powershell
$env:ASOUL_TAURI_NATIVE_FRAME = '1'
pnpm dev:desktop
```

验证完成后清理当前终端变量：

```powershell
Remove-Item Env:ASOUL_TAURI_NATIVE_FRAME -ErrorAction SilentlyContinue
```

## Windows 门禁清单（Windows 11 已通过）

以下项目已在 Windows 11 真机完成操作验证，自绘方案进入正式实现：

- 八个边和角均可缩放，最小尺寸为 960x600。
- 拖到顶部最大化，拖到左右边半屏，拖到四角四分屏。
- `Win+Up/Down/Left/Right` 行为正确。
- 悬停自绘最大化按钮出现 Windows 11 Snap Layouts 菜单。
- 双击标题栏切换最大化；最大化后拖下可还原并跟随光标。
- 最小化、最大化/还原、关闭按钮行为正确。
- 窗口具有系统圆角、阴影和最大化动画。
- 打开“测试遮罩”后，标题栏区域不能拖动窗口。
- Windows 缩放 150% 时初始逻辑尺寸为 1280x820，最小尺寸正确。
- 双显示器间移动、贴靠和缩放正确。

后续若 Tauri、wry 或 WebView2 升级导致任一硬性项回归，应优先修复集中式 Win32
实现；无法稳定恢复时回退原生标题栏，这不阻塞 Tauri 迁移。
