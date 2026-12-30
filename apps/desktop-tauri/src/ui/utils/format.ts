/**
 * 通用格式化工具。
 * 服务范围：DraftCard（大小/时间）、TaskCenter（字节数与进度）、ClockInput（时间）。
 */

/** 两位补零（时钟列渲染复用）。 */
export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 秒数格式化为 HH:MM:SS（负值按 0 处理，非整数四舍五入）。 */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/**
 * 解析 HH:MM:SS 文本为秒数。
 * @returns 合法返回总秒数；格式错误或分/秒越界返回 null（由调用方决定回退策略）。
 */
export function parseClock(text: string): number | null {
  const match = text.trim().match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  if (m > 59 || s > 59) return null;
  return h * 3600 + m * 60 + s;
}

/** 字节数展示：小于 1 MiB 显示 KB，其余显示 MB（任务卡片进度用）。 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 草稿预估大小展示：0 或非法值显示“大小未知”，>=1 GiB 显示 GB，否则 MB。 */
export function sizeLabel(bytes: number): string {
  return bytes > 0
    ? `约 ${(bytes / (bytes >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2)).toFixed(
        1
      )} ${bytes >= 1024 ** 3 ? 'GB' : 'MB'}`
    : '大小未知';
}
