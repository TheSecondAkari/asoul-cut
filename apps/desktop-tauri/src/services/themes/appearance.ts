/** 主题模型与纯配置校验；资源的复制/删除由 themes 服务负责。 */
import { themePresets } from './themePresets';

export type Appearance = {
  preset: string;
  mode: 'light' | 'dark' | 'system';
  /** 强调色（按钮/选中/链接）；缺省跟随预设。设置后中性底色默认随其自动派生。 */
  accent?: string;
  /** 次要底色：覆盖派生色源，单独决定侧栏/内容区/边框等中性色；缺省由 accent 派生。 */
  surfaceTint?: string;
  art: number;
  surface: number;
  radius: number;
  blur: number;
  position: number;
  mascot: boolean;
  motion: boolean;
  fit: 'cover' | 'contain';
  /** 背景图铺设范围：仅内容区、内容区+侧栏、覆盖整窗（含顶栏）、跟随桌面（窗口透明）。 */
  scope: 'content' | 'workspace' | 'window' | 'desktop';
  /** 整窗模式下内容区压层的不透明度（%）；跟随桌面时不用压层。 */
  veil: number;
  /** 跟随桌面的毛玻璃浓度（%）：越大壁纸被磨砂着色压得越淡。 */
  glass: number;
  sidebarOpacity: number;
  sidebarBlur: number;
  titlebarOpacity: number;
  titlebarBlur: number;
  backgroundAsset?: string;
  mascotAsset?: string;
};
export type SavedTheme = {
  id: string;
  name: string;
  createdAt: string;
  usedAt: string;
  appearance: Appearance;
};
export type ThemeState = {
  current: Appearance;
  activeId?: string;
  custom?: boolean;
  saved: SavedTheme[];
};
/** 默认外观：与「花间来信」预设的 preset/弗洛洛.json 一致，浅深色默认跟随系统。 */
export const defaultAppearance: Appearance = {
  preset: 'flora',
  mode: 'system',
  art: 90,
  veil: 0,
  glass: 42,
  surface: 70,
  radius: 14,
  blur: 0,
  position: 35,
  sidebarOpacity: 12,
  sidebarBlur: 6,
  titlebarOpacity: 72,
  titlebarBlur: 12,
  mascot: true,
  motion: true,
  fit: 'cover',
  scope: 'workspace',
};
export const validAsset =
  /^[0-9a-f-]{36}\/(background|mascot)\.(png|jpg|webp)$/;

/** Mac 使用原生顶栏且未接通窗口透出；应用内插画仍支持内容区与侧栏。 */
export function supportedAppearanceScopes(
  os: 'Windows' | 'Darwin'
): Appearance['scope'][] {
  return os === 'Darwin'
    ? ['content', 'workspace']
    : ['content', 'workspace', 'window', 'desktop'];
}

/** 把任意输入收敛为合法 Appearance：非法字段回落默认值，结构错误返回默认配置。 */
export function normalizeAppearance(
  value: unknown,
  os: 'Windows' | 'Darwin' = 'Windows'
): Appearance {
  const v =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const scope = supportedAppearanceScopes(os).includes(
    v.scope as Appearance['scope']
  )
    ? (v.scope as Appearance['scope'])
    : os === 'Darwin' && v.scope === 'window'
    ? 'workspace'
    : 'content';
  const number = (key: keyof Appearance, min: number, max: number) => {
    const item = v[key];
    return typeof item === 'number' && Number.isFinite(item)
      ? Math.min(max, Math.max(min, item))
      : (defaultAppearance[key] as number);
  };
  return {
    preset:
      typeof v.preset === 'string' &&
      themePresets.some((p) => p.id === v.preset)
        ? v.preset
        : 'flora',
    mode: v.mode === 'light' || v.mode === 'dark' ? v.mode : 'system',
    accent:
      typeof v.accent === 'string' && /^#[0-9a-f]{6}$/i.test(v.accent)
        ? v.accent
        : undefined,
    surfaceTint:
      typeof v.surfaceTint === 'string' && /^#[0-9a-f]{6}$/i.test(v.surfaceTint)
        ? v.surfaceTint
        : undefined,
    art: number('art', 0, 100),
    veil: number('veil', 0, 100),
    glass: number('glass', 0, 100),
    surface: number('surface', 70, 100),
    radius: number('radius', 0, 24),
    blur: number('blur', 0, 12),
    position: number('position', 0, 100),
    sidebarOpacity: number('sidebarOpacity', 0, 100),
    sidebarBlur: number('sidebarBlur', 0, 30),
    titlebarOpacity: number('titlebarOpacity', 0, 100),
    titlebarBlur: number('titlebarBlur', 0, 30),
    mascot: v.mascot !== false,
    motion: v.motion !== false,
    fit: v.fit === 'contain' ? 'contain' : 'cover',
    scope,
    backgroundAsset:
      typeof v.backgroundAsset === 'string' &&
      validAsset.test(v.backgroundAsset)
        ? v.backgroundAsset
        : undefined,
    mascotAsset:
      typeof v.mascotAsset === 'string' && validAsset.test(v.mascotAsset)
        ? v.mascotAsset
        : undefined,
  };
}
