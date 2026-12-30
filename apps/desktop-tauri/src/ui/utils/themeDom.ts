/**
 * 主题外观到文档根节点 CSS 变量/背景图的副作用。
 * 服务范围：hooks/useThemes 的两个应用 effect（变量同步、用户图片挂载）。
 * 纯 DOM 副作用集中于此，hook 只负责状态与持久化事务。
 */
import { themePresets } from '../../services/themes/themePresets';
import { readThemeAsset, type Appearance } from '../../services/themes/themes';
import { capAccent, clampLuminance, deriveNeutrals, liftAccent } from './color';

/** 预设主题类型（主题预设数组元素形状）。 */
export type ThemePreset = (typeof themePresets)[number];

const VARIABLE_KEYS = [
  'accent',
  'tint',
  'canvas',
  'sidebar',
  'ink',
  'muted',
  'line',
] as const;

/**
 * 把当前外观写入 :root CSS 变量、data-* 标记与 body 动效类。
 * 无返回值；幂等，可随外观变化重复调用。
 */
export function applyThemeVariables(
  appearance: Appearance,
  preset: ThemePreset,
  dark: boolean
): void {
  // 强调色分两档：
  // --accent 用于文字/图标/洗色——深色提亮到 L≈0.5 保证印在深底可读，
  // 浅色保持原色（印在浅底上）。
  // --accent-strong 用于实心表面（主按钮、进度条、选中格），文字恒白：
  // 浅色只对过亮的颜色单向压暗到白字 AA（L≤0.18，白字 ≥4.5:1），深色
  // 双向钳到 L≈0.15（白字约 5:1、对深底区分约 3:1 以上）。
  const baseAccent = appearance.accent ?? preset.accent;
  const accent = dark ? liftAccent(baseAccent) : baseAccent;
  const accentStrong = dark
    ? clampLuminance(baseAccent, 0.15)
    : capAccent(baseAccent);
  // 中性底色恒由色源派生：手选底色优先，否则强调色（含预设原色）。
  const neutrals = deriveNeutrals(appearance.surfaceTint ?? baseAccent, dark);
  const palette = { ...neutrals, accent };
  const style = document.documentElement.style;
  for (const key of VARIABLE_KEYS) style.setProperty(`--${key}`, palette[key]);
  style.setProperty('--accent-strong', accentStrong);
  style.setProperty('--surface-rgb', dark ? '34,45,50' : '255,255,252');
  // 实心表面文字恒白：两档填充色的亮度上限已保证白字始终可读。
  style.setProperty('--accent-ink', '#ffffff');
  style.setProperty('--surface-alpha', String(appearance.surface / 100));
  style.setProperty('--radius', `${appearance.radius}px`);
  style.setProperty('--art-opacity', String(appearance.art / 100));
  style.setProperty('--art-blur', `${appearance.blur}px`);
  style.setProperty('--art-position', `${appearance.position}%`);
  style.setProperty('--art-fit', appearance.fit);
  style.setProperty('--content-veil', `${appearance.veil}%`);
  style.setProperty('--sidebar-opacity', `${appearance.sidebarOpacity}%`);
  style.setProperty('--sidebar-blur', `${appearance.sidebarBlur}px`);
  style.setProperty('--titlebar-opacity', `${appearance.titlebarOpacity}%`);
  style.setProperty('--titlebar-blur', `${appearance.titlebarBlur}px`);
  document.documentElement.dataset.backgroundScope = appearance.scope;
  document.documentElement.dataset.themeMode = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.body.classList.toggle('no-motion', !appearance.motion);
}

/**
 * 挂载背景/角色图：先应用预设内置图，再异步替换为用户持久化图片的 blob URL。
 * @returns 清理函数（失效异步结果并释放已创建的 blob URL），供 React effect cleanup 调用。
 */
export function mountThemeAssets(
  appearance: Appearance,
  preset: ThemePreset,
  onError: (message: string) => void
): () => void {
  let active = true;
  const urls: string[] = [];
  const style = document.documentElement.style;
  style.setProperty('--art', preset.art ? `url("${preset.art}")` : 'none');
  style.setProperty(
    '--mascot',
    appearance.mascot && preset.mascot ? `url("${preset.mascot}")` : 'none'
  );
  void (async () => {
    for (const [field, variable] of [
      ['backgroundAsset', '--art'],
      ['mascotAsset', '--mascot'],
    ] as const) {
      const asset = appearance[field];
      if (!asset || (field === 'mascotAsset' && !appearance.mascot)) continue;
      try {
        const blob = await readThemeAsset(asset);
        if (!active) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        style.setProperty(variable, `url("${url}")`);
      } catch {
        if (active) onError('部分主题图片无法读取，已使用预设素材');
      }
    }
  })();
  return () => {
    active = false;
    urls.forEach((url) => URL.revokeObjectURL(url));
  };
}
