/**
 * 主题颜色工具（纯函数，入参/返回均为 #rrggbb）。
 * 服务范围：themeDom 应用 CSS 变量——由单一色源派生整套中性底色、
 * 强调色按浅/深模式做亮度归一（实心表面恒配白字）。
 */

type RGB = readonly [number, number, number];

function toRgb(hex: string): RGB {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)!
    .map((s) => parseInt(s, 16));
  return [r, g, b];
}

function toHex([r, g, b]: RGB): string {
  return (
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(v)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

/** sRGB 通道线性混合：t=0 取 a，t=1 取 b。 */
export function mix(a: string, b: string, t: number): string {
  const ca = toRgb(a);
  const cb = toRgb(b);
  return toHex([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
  ]);
}

/** WCAG 相对亮度（sRGB 解码后加权）。 */
export function relativeLuminance(hex: string): number {
  return toRgb(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}

/**
 * 在与伙伴色的混合轴上二分搜索相对亮度最接近目标的比例。
 * increasing=false 用于向黑混（亮度随比例递减），true 用于向白混（递增）。
 */
function mixToLuminance(
  hex: string,
  partner: string,
  target: number,
  increasing: boolean
): string {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 28; i++) {
    const t = (lo + hi) / 2;
    const above = relativeLuminance(mix(hex, partner, t)) > target;
    // 递增轴：亮度超目标要向左收；递减轴：超目标要向右收。
    if (above !== increasing) lo = t;
    else hi = t;
  }
  return mix(hex, partner, (lo + hi) / 2);
}

/** 过暗则向白提亮到目标亮度；已够亮的颜色原样返回（不压暗）。 */
export function liftAccent(hex: string, target = 0.5): string {
  return relativeLuminance(hex) < target
    ? mixToLuminance(hex, '#ffffff', target, true)
    : hex;
}

/**
 * 过亮则向黑压暗到目标亮度；已够深的颜色原样返回（不提亮）。
 * 默认 0.18 对应白字对比约 4.56:1（AA 4.5:1 留数值余量）。
 */
export function capAccent(hex: string, target = 0.18): string {
  return relativeLuminance(hex) > target
    ? mixToLuminance(hex, '#000000', target, false)
    : hex;
}

/**
 * 双向亮度钳制（深色填充档用）：过亮向黑、过暗向白，都收敛到目标亮度。
 * 目标 0.15 保证白字对比约 5:1、对深色画布区分约 3:1 以上。
 */
export function clampLuminance(hex: string, target = 0.15): string {
  return liftAccent(capAccent(hex, target), target);
}

/** 派生中性色集合：除强调色外的六个主题 token。 */
export type NeutralPalette = {
  tint: string;
  canvas: string;
  sidebar: string;
  ink: string;
  muted: string;
  line: string;
};

/* 基底与混入比例参照 flora 预设现有浓度反推校准；
   tint 为悬停浅底、canvas 内容区底、sidebar 侧栏底、line 边框、
   muted 次要文字、ink 正文。深色基底为原有写死中性灰。 */
const LIGHT_RECIPES = {
  tint: ['#ffffff', 0.11],
  canvas: ['#fafcf9', 0.04],
  sidebar: ['#f2f6f1', 0.08],
  line: ['#e4e9e3', 0.16],
  muted: ['#76817b', 0.26],
  ink: ['#26302a', 0.12],
} as const;
const DARK_RECIPES = {
  tint: ['#303b40', 0.16],
  canvas: ['#192227', 0.06],
  sidebar: ['#141d22', 0.07],
  line: ['#344247', 0.12],
  muted: ['#9caeaa', 0.14],
  ink: ['#e5eae5', 0.05],
} as const;

/**
 * 由单一色源（强调色或用户手选底色）派生整套中性底色。
 * 浅色下 muted 额外做亮度上限保护，避免亮黄等色源把次要文字冲淡到
 * 与画布对比不足；深色色源混入比例低，天然保持层级。
 */
export function deriveNeutrals(source: string, dark: boolean): NeutralPalette {
  const recipes = dark ? DARK_RECIPES : LIGHT_RECIPES;
  const palette = Object.fromEntries(
    Object.entries(recipes).map(([key, [base, ratio]]) => [
      key,
      mix(base, source, ratio),
    ])
  ) as NeutralPalette;
  if (!dark && relativeLuminance(palette.muted) > 0.26) {
    // 向正文色回压，直到次要文字亮度回到可读区间（最多混入 40%）。
    let muted = palette.muted;
    for (let i = 0; i < 16 && relativeLuminance(muted) > 0.26; i++)
      muted = mix(muted, palette.ink, 0.12);
    palette.muted = muted;
  }
  return palette;
}
