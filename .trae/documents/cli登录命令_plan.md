# CLI 登录命令与登录门禁 实施计划（简版）

## 目标

1. 新增 `auth login`：终端展示二维码，扫码后写入与 GUI 共享的系统凭据库；
2. 统一登录门禁：resolve/export 默认必须登录；resolve 保留显式匿名降级；
3. 登录提示说明「为什么必须登录」及画质/音质上限与账号权限（大会员等）的关系；
4. 同步 skill 与文档。

## 改动内容

### 1. `auth login`（TS 侧为主，Rust/IPC 零改动）

- [parse.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/parse.ts)：`AuthCommand.sub` 增加 `'login'`；支持 `--json`、`--qr-file <path>`（可选，存 PNG）；help 文本更新。
- 新增 `src/cli/commands/authLogin.ts`：
  - 已登录：直接显示当前账号、退出码 0；
  - 调现有 [loginWithQrCode](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/services/auth/auth.ts#L171-L239)（生成→2s 轮询→cookie→nav 校验→writeCredential），无新业务逻辑；
  - 终端二维码：用已是依赖的 `qrcode` 渲染字符块（小尺寸，适配 Windows 终端），同时打印二维码原始 URL 兜底；
  - `--json`：等待/已扫码状态走 stderr NDJSON（含 url、可选 png data URL），最终用户信息走 stdout；
  - 沿用现有约 3 分钟过期报错与 Ctrl+C 取消。
- [bootstrap.ts](file:///d:/myProject/asoul-cut/apps/desktop-tauri/src/cli/bootstrap.ts)：分发 auth login；免责声明门禁对 login 同样适用。
- 实现首步先验证：CLI 模式下轮询响应的 Set-Cookie 响应头可正常取得（共用 fetch_text IPC，风险低）。

### 2. 登录门禁与匿名降级

- resolve：默认未登录 → 退出码 3，错误信息见下；
- resolve 新增 `--allow-anonymous`：显式降级。人类模式在画质/字幕区块上方提示「未登录：仅显示低清晰度（通常最高 480P），字幕可能缺失」；JSON 顶层加 `loggedIn:false`、`degraded:true`；
- export：维持必须登录，错误信息改为指引 login（不提供匿名口子）；
- 规则一句话：除 `auth login`/`auth status` 及显式 `--allow-anonymous` 外，业务命令均需登录。

### 3. 登录必要性说明（统一文案，CLI 与 skill 共用要点）

未登录提示中包含：

- 为什么必须登录：B 站对匿名请求只返回低清晰度（通常最高 480P）且不返回/不授权字幕；登录后才能看到完整画质与字幕清单；
- 上限与账号权限相关：可获取的最高画质/音质（如 1080P 高码率、4K、Hi-Res/全景声）取决于账号状态，大会员可解锁更高档位；非会员即使登录也拿不到会员专属档位——这是 B 站侧限制，不是工具问题；
- 操作指引：运行 `asoul-cut-cli auth login` 扫码（也可在桌面应用内扫码，凭据共享）。

### 4. Skill 与文档同步

- 更新 [SKILL.md](file:///d:/myProject/asoul-cut/apps/desktop-tauri/skills/asoul-cut-cli/SKILL.md) 与 cli-reference.md：
  - 工作流改为 `auth status` → 未登录走 `auth login`（替换现有的"去 GUI 扫码"描述）；
  - 新增排障指引小节：拿不到最高画质/字幕时，按 ①是否登录 ②账号是否大会员/会员档位 ③该视频本身是否有该档位 的顺序排查；
  - 补 `--allow-anonymous` 说明。
- [.trae 项目级 skill](file:///d:/myProject/asoul-cut/.trae/skills/asoul-cut-cli/SKILL.md) 只保留指针（指向 apps 母版），不复制正文；打包安装的母版以 apps 下为准。
- 更新 [AGENTS.md](file:///d:/myProject/asoul-cut/apps/desktop-tauri/AGENTS.md) 无头命令行小节（auth 含 status/login、门禁规则）。

### Skill 语言：建议保持英文

- 理由：skill 走 agentskills.io 开放标准、会安装到 ~/.claude/skills 等多 AI 目录，英文是生态通用语；AI 消费时英文/中文效果无差别，且命令与字段名本来就是英文，英文写更紧凑、不易混杂；
- CLI 面向用户的提示文字仍用中文；skill 中排障小节会用简单英文，关键处括注中文术语（如 大会员 / premium membership），保证中文 AI 转述准确；
- 如你更希望全中文，也可以改——只是跨生态分发时通用性略降。

## 验证

- `pnpm --filter asoul-cut-desktop-tauri run check`；
- 手测：auth login 扫码成功并写凭据 → auth status/GUI 同步生效；resolve 未登录被拒；`--allow-anonymous` 输出降级标记；export 未登录提示 login；二维码在终端可读、Ctrl+C 可中止。

## 风险

- 终端二维码渲染兼容性：默认小尺寸 + URL 兜底，必要时 `--qr-file`；
- B 站匿名返回策略变化：降级文案只描述"通常"现象，以实际 accept_quality 为准；
- 旧习惯（GUI 扫码）不受影响，两条路都保留。
