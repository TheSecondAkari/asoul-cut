import { cloneDeep } from 'lodash';

export const normalizeThemeConfig = (values: any) => {
  const result = cloneDeep(values || {});

  // 处理 mainImg 的透明效果
  if (result.theme?.mainImg?.opacityConfig) {
    const { type, direction, startPosition, endPosition, startOpacity, endOpacity } = result.theme.mainImg.opacityConfig;

    if (type === 'opacity') {
      // 整体透明，清除 mask 相关属性，保留 opacity
      delete result.theme.mainImg.style?.mask;
    } else if (type === 'gradient' && direction) {
      // 渐变透明，清除 opacity，使用 mask
      delete result.theme.mainImg.style?.opacity;
      const startColor = `rgba(0, 0, 0, ${startOpacity ?? 1})`;
      const endColor = `rgba(0, 0, 0, ${endOpacity ?? 0})`;
      result.theme.mainImg.style = {
        ...result.theme.mainImg.style,
        maskImage: `linear-gradient(${direction}, ${startColor} ${startPosition || 0}%, ${endColor} ${endPosition || 100}%)`,
      };
    }
  }

  // 处理 background 的透明效果
  if (result.theme?.background?.opacityConfig) {
    const { type, direction, startPosition, endPosition, startOpacity, endOpacity } = result.theme.background.opacityConfig;

    if (type === 'opacity') {
      // 整体透明，清除 mask 相关属性，保留 opacity
      delete result.theme.background.style?.mask;
    } else if (type === 'gradient' && direction) {
      // 渐变透明，清除 opacity，使用 mask
      delete result.theme.background.style?.opacity;
      const startColor = `rgba(0, 0, 0, ${startOpacity ?? 1})`;
      const endColor = `rgba(0, 0, 0, ${endOpacity ?? 0})`;
      result.theme.background.style = {
        ...result.theme.background.style,
        maskImage: `linear-gradient(${direction}, ${startColor} ${startPosition || 0}%, ${endColor} ${endPosition || 100}%)`,
      };
    }
  }

  return result;
};
