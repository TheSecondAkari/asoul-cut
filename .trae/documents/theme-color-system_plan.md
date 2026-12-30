# 主题配色系统：主色自动派生 + 次要底色覆盖 + 深色白字 实施计划

## 现状调研结论

当前主题链路：

- 模型 `services/themes/appearance.ts`：`Appearance` 只有一个可覆盖颜色 `accent?`（强调色），其余六色固化在每套预设 `themePresets.ts`（accent/tint/canvas/sidebar/ink/muted/line）。
- 应用 `ui/utils/themeDom.ts::applyThemeVariables`：
  - 浅色：`{ ...preset, accent }`——改强调色只换按钮色，侧栏/内容区仍是预设底色，造成"蓝按钮配绿底"这类不协调（用户反馈点 1）。
  - 深色：六色中性灰（#192227 系）对所有预设写死；预设 accent 经 `lighten()`（+55% 白）调成粉彩，`readableColor()` 按相对亮度返回深色文字 `#17271e`——按钮发白、黑字观感不清（用户反馈点 2）。自定义 accent 在深色下又是原样使用、不走 lighten，两条路径不一致。
- 消费方：`--accent/--tint/--canvas/--sidebar/--ink/--muted/--line/--surface-rgb/--accent-ink` 共 9 个 token，被 25 个 CSS 文件引用；卡片色走独立的 `--surface-rgb`（浅色 255,255,252 / 深色 34,45,50）。
- UI：`AppearanceCustomizer.tsx` 自由调整区只有一个"强调色"取色器，无重置；`useThemes.change` 走静默事务可即时预览，适合取色器高频拖动。
- 持久化：`normalizeAppearance` 对缺字段宽容（version 1），新增可选 hex 字段对旧配置/已存主题天然兼容。

> 2026-10-15 二次修订（用户反馈嘉然/贝拉/奶油金浅色按钮黑字不清）：`--accent-ink` 恒为白色，删除 readableColor 黑/白二选一；浅色填充档改为 `capAccent`（仅向黑单向压暗，目标 L=0.18，白字 ≥4.5:1，已够深的 5 套预设原色不动，3 套过亮的微加深约 5%）；mixToLuminance 二分需按混合轴单调性传 increasing 方向（向白/向黑判定相反）。不提供按钮文字色取色器。
>
> 2026-10-15 修订（用户要求移除全部兼容逻辑）：删除 `Appearance.version` 字段与版本检查；预设删除手工六色，只保留 accent 与素材，中性色对预设/自定义恒走 `deriveNeutrals(surfaceTint ?? accent)` 单一路径；normalizeAppearance 对任意输入安全收敛、不抛错；loadThemeState 移除逐主题/当前配置的死 try/catch，仅保留存储 JSON 物理损坏的外层回落。

## 设计决策（已与用户确认）

1. **自动派生为主 + 次要底色手动覆盖（两者都要）**：
   - 未做任何颜色自定义时：完全沿用预设手工配色（含现有深色中性灰），零视觉回归。
   - 选了"强调色"后：tint/canvas/sidebar/line/muted/ink 全部由强调色自动派生，浅/深均跟随。
   - 再选"底色"后：上述六个中性色改由次要底色派生；强调色仍只管按钮/选中/链接等强调元素。
2. **深色模式底色跟随主色色调**：自动派生时深色中性灰混入色源色相；预设未自定义时保持现有中性深灰。
3. **深色按钮文字统一白色**：废弃粉彩 lighten 方案，深色填充色经亮度钳制到相对亮度 ≈0.15 的中等饱和度色，白字对比度约 5:1、对深色底也有足够区分。该修正对预设和自定义同时生效。

> 实施补充（数值验证时发现）：强调色在深色下分两档——`--accent`（提亮到 L≈0.5，只提亮不压暗）供文字/图标/洗色/描边使用；`--accent-strong`（L≈0.15）仅供主按钮、侧栏主操作、进度条、时钟选中格四种填充表面。否则压暗色印在 tint/深底上的文字对比不足。`color.ts` 导出 `clampLuminance`/`liftAccent`，base.css 增加 `--accent-strong: var(--accent)` 首帧回落。

## Files and Modules

- `apps/desktop-tauri/src/services/themes/appearance.ts`：`Appearance` 增加可选 `surfaceTint?: string`（次要底色），`normalizeAppearance` 增加同 accent 的 `#rrggbb` 校验。version 仍为 1（纯加字段，旧配置自动得 undefined）。
- `apps/desktop-tauri/src/ui/utils/color.ts`：新增 `mix`/`relativeLuminance`/`darkAccent`/`deriveNeutrals`；删除不再使用的 `lighten`。
- `apps/desktop-tauri/src/ui/utils/themeDom.ts`：重写调色板解析（预设 / accent 派生 / surfaceTint 派生三分支 × 浅深），accent-ink 继续用 `readableColor`。
- `apps/desktop-tauri/src/ui/components/themes/AppearanceCustomizer.tsx`：强调色行加"重置"；新增"底色（侧栏/内容区）"取色器行，未设置时显示自动派生预览色并可一键清除；少量说明文案。
- `apps/desktop-tauri/src/ui/components/themes/ThemesView/index.css`：取色器行重置按钮样式（复用 text-button 幽灵风格，不新增色值）。
- `apps/desktop-tauri/src/ui/hooks/useThemes.ts`：`name` 中"未保存自定义"判定补 `surfaceTint`。
- `docs/桌面端视觉与主题设计方案.md`：第 4 节补充配色派生契约（字段、三分支规则、深色亮度钳制与白字保证）。

## 配色派生规则（color.ts，纯函数）

入参/出参均为 `#rrggbb`，sRGB 空间与白/黑/固定基底混合（色相在低比例混合下自然保留，与现有预设的肉眼调色思路一致）。

- `mix(a, b, t)`：通道线性混合。
- `relativeLuminance(hex)`：WCAG sRGB→线性→0.2126/0.7152/0.0722。
- `darkAccent(hex)`：二分搜索混合比例，把输出相对亮度钳到目标 0.15（过亮向黑混、过暗向白混）。落点 L≈0.15 时白字对比度 ≈5.2:1，对 #192227 底（L≈0.014）区分 ≈3.9:1；且必然低于 `readableColor` 的 0.179 阈值 → 恒返回白字。鲜黄等亮色在深色下会被压成深金褐，属预期。
- `deriveNeutrals(source, dark)`：

  浅色（基底参照 flora 预设现有浓度反推）：

  | token  | 基底 | 混入色源 |
  | ------ | ---- | -------- |
  | tint   | #ffffff | 11% |
  | canvas | #fafcf9 | 4% |
  | sidebar| #f2f6f1 | 8% |
  | line   | #e4e9e3 | 16% |
  | muted  | #76817b | 26% |
  | ink    | #26302a | 12% |

  深色（基底为现有写死中性色）：

  | token  | 基底 | 混入色源 |
  | ------ | ---- | -------- |
  | tint   | #303b40 | 16% |
  | canvas | #192227 | 6% |
  | sidebar| #141d22 | 7% |
  | line   | #344247 | 12% |
  | muted  | #9caeaa | 14% |
  | ink    | #e5eae5 | 5% |

  `--surface-rgb` 保持 255,255,252 / 34,45,50 不变（卡片维持中性白/中性深灰，底色带色相而卡片中性，层级更清晰；与现有预设观感一致）。

themeDom 解析：

```text
accent = appearance.accent ?? preset.accent
深色时 accent 一律走 darkAccent（预设、自定义统一）
colorSource = appearance.surfaceTint ?? appearance.accent（均用原色，不做 darkAccent）
无 colorSource → 浅色 {...preset}；深色现有写死中性色（现状不变）
有 colorSource → deriveNeutrals(colorSource, dark)，再覆盖 accent
--accent-ink = readableColor(accent)
```

## UI 变更

- 自由调整区"强调色"label 旁：自定义时出现文字按钮"重置"（清空 accent）。
- 新增一行"底色"：`<input type=color>`；值 = `surfaceTint ?? deriveNeutrals(accent, dark).sidebar`（未自定义时展示"当前自动效果"，拖动选择即落为自定义）；右侧"自动"文字按钮在自定义后出现，点击清除 surfaceTint。
- 两行均走现有 `change()` 静默事务，拖动即时预览、不锁 UI（沿用既有高频编辑策略）。
- 配置导入导出自动携带 surfaceTint（exportConfig 整对象序列化，无需特殊处理）。

## Implementation Steps

1. `appearance.ts` 增加 `surfaceTint` 字段与归一化校验。
2. `color.ts` 实现四个纯函数并删除 `lighten`；同步更新文件头注释。
3. `themeDom.ts` 按上面三分支规则重写 palette 组装，更新注释。
4. `useThemes.ts` 补自定义名判定。
5. `AppearanceCustomizer.tsx` + `ThemesView/index.css` 完成两个取色器行与重置。
6. 更新视觉与主题设计方案文档第 4 节契约。
7. 自测与交付（见 Validation）。

## Dependencies and Considerations

- 颜色派生放在 `ui/utils`（DOM 侧），不进 services：预设数据虽在 services，但派生属展示计算，且不影响 CLI 等其他消费方。
- 不新增配置版本号：可选字段 + 宽容归一化，旧配置/已存主题/导入 JSON 全部兼容。
- 语义变化：已有"自定义 accent + 预设底色"的用户升级后底色会变为派生色——这正是本次要修的行为；"恢复预设"可一键回到手工配色。
- 危险色（--danger）、滚动条、focus ring 不在本次范围，自动跟随 accent 即可，无需改动。
- 深色派生的 tint 用于 hover 底/文字按钮 hover，混色 16% 已核对 accent 文字在其上可读；侧栏 active 项底为 surface、字为 accent，不受影响。

## Validation

- `pnpm check:desktop`（typecheck/Vite + 分层 AST 门禁）全绿。
- Node 一次性脚本（放系统临时目录、用后即删）直接引入 color 纯函数，打印 8 套预设 + 若干边界色（#ffdd33 亮黄、#102030 极暗、#ff66aa 粉）在浅/深下的派生六色、darkAccent 与白字对比度数值，人工核对亮度带与对比度。
- 交付用户真机目验（用户偏好手动详测）：① 8 套预设浅色外观不变；② 8 套预设深色按钮均为中等饱和色+白字；③ 改强调色后浅/深两侧按钮、侧栏、内容区、边框、hover 全部同色相；④ 设底色后强调色与底色分离可控；⑤ 两个"重置/自动"恢复路径；⑥ 深色跟随系统切换；⑦ 另存主题→切走→切回，快照含 surfaceTint；⑧ 导出/导入 JSON 往返。

## Risks

- 某些色相（高饱和黄/青）低比例混入白色后 tint/line 偏脏：比例已按现有预设浓度校准；真机目验若个别色不佳，只调 color.ts 常量表，不动架构。
- color input 展示派生色但 value 受控：选择即写入 surfaceTint，不会出现"看得到存不下"；清除靠显式"自动"按钮，避免受控/非受控混淆。
- agent 沙箱无法启动 Tauri GUI（EBWebView 限制），真机目验由用户在自己终端 `pnpm dev:desktop` 执行；受阻不回退为"推定通过"，明确列为待验项。
