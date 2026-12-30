# 辅助脚本导航

脚本按功能归类，用户命令从仓库根运行；应用目录的 `package.json` 也引用这里的脚本。

| 位置 | 用途 | 常用入口 |
| --- | --- | --- |
| [tauri/](./tauri/) | 桌面构建、绿色包归档、版本同步、发布及分层/IPC/DEV 门禁 | `pnpm build:desktop`、`pnpm check:desktop`、`pnpm release:desktop:dry` |
| [extension/](./extension/) | 插件发布打包与一键打 tag（`extension-v*`） | `pnpm package:extension`、`pnpm release:extension:dry`、`pnpm release:extension` |
| [github/](./github/) | 主仓库 GitHub Release 创建/更新与附件上传（桌面端与插件共用） | Actions 发布 job 调用；`--dry-run` 可离线校验参数与附件 |
| [cli-verify/](./cli-verify/) | CLI 协议、Skill ZIP、媒体/文本导出、任务清理、批次取消与恢复回归 | `pnpm verify:cli` |
| [checks/check-docs.cjs](./checks/check-docs.cjs) | 维护文档的本地链接检查 | `pnpm check:docs` |
| [checks/check-extension.cjs](./checks/check-extension.cjs) | 插件 MV3 manifest、入口资源及拷贝完整性检查 | `pnpm check:extension`（需已有插件构建产物） |
| [cdp-desktop-probe.cjs](./cdp-desktop-probe.cjs) | Windows 桌面 DEV 的 CDP 检查工具 | 参数见脚本；不替代正式用户链路验收 |
| [clean-cache.cjs](./clean-cache.cjs) | 删除依赖、构建产物和开发缓存，并清理 pnpm store | `pnpm clean:cache`（需要清理时执行，无预览或帮助模式） |
| [sync-ffmpeg-core.cjs](./sync-ffmpeg-core.cjs) | 从已锁定的 `@ffmpeg/core` / `@ffmpeg/core-mt` 依赖同步 ffmpeg-core 到插件 `public/vendor/{multi,single}/`，不入库 | `pnpm install` 自动执行（postinstall）；手动执行 `pnpm sync:ffmpeg-core` |
| [generate-icons.cjs](./generate-icons.cjs) | 从统一母图生成插件与桌面图标 | `pnpm icons:generate`，可加 `--rounded` |
| [pack-changes.cjs](./pack-changes.cjs) | 按仓库目录结构打包当前改动文件 | `pnpm pack:changes --dry-run`、`pnpm pack:changes` |

`cli-verify.cjs` 按平台分发：Windows 使用同目录的 `cli-verify.ps1`，
macOS 使用 `cli-verify.sh` 和 `cli-verify-macos.cjs`；
`cli-verify-text.cjs` 共用文本核验，`cli-verify-skill.cjs` 共用 Skill ZIP 用例，
`send-ctrl-c.ps1` 仅辅助 Windows 的取消用例。
在线阶段要求已登录、已接受声明且 GUI/其他 CLI 已退出；脚本会隔离并恢复原 CLI 任务记录。
macOS 支持 `pnpm verify:cli --phase offline`，其他阶段与恢复说明见
[CLI 验证指南](../../docs/桌面端CLI-macOS验证.md)。
两平台均可单独运行 `pnpm verify:cli --phase skill --cli <待测CLI路径>`，
无需登录、接受声明、退出 GUI 或准备 FFmpeg；只在本轮测试目录写 ZIP 和日志，
不访问或隔离应用任务目录。共用用例同时接入默认 `all` 和 `contract`；
macOS 的 `offline` 也包含它。可加 `--out <报告目录>` 指定本套件输出目录。

独立工具暂留本目录根部，形成多文件配套后再考虑分组。脚本迁移时同步调用方、
仓库根路径计算与文档；`pnpm` 命令、构建产物和测试输出路径保持稳定。
