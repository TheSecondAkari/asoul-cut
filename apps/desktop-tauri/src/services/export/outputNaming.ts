export function normalizeOutputFilename(value: string): string {
  const normalized = value
    .replace(/\.(mp4|m4a)$/i, '')
    .normalize('NFKC')
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  return Array.from(normalized || 'bilibili-clip')
    .slice(0, 72)
    .join('');
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 与内核一致：四舍五入到整秒，小时仅在需要时出现。 */
function clipTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${pad2(h)}h${pad2(m)}m${pad2(s)}s` : `${pad2(m)}m${pad2(s)}s`;
}

/** 切片文件名的时间后缀；区间非法时返回 undefined，避免展示假提示。 */
export function clipRangeSuffix(
  start: number,
  end: number
): string | undefined {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
    return undefined;
  return `_${clipTime(start)}-${clipTime(end)}`;
}

/** 在规范化文件名后追加实际区间；切片名以文件名上限 72 字符为准，后缀不截断。 */
export function withClipRange(
  base: string,
  start: number,
  end: number
): string {
  const normalized = normalizeOutputFilename(base);
  const suffix = clipRangeSuffix(start, end);
  return suffix ? `${normalized}${suffix}` : normalized;
}
