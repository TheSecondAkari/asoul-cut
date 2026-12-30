import { call } from './tauri/ipc';
export const openExternalUrl = (url: string) => call<void>('open_external_url', { url });
export const openDirectory = (path: string) => call<void>('open_directory', { path });
/**
 * 在系统默认浏览器打开 B 站原视频页面，界面内不嵌入第三方播放器。
 * startSeconds 用于切片草稿：附加官方页面的 t 参数，从片段起点开播以便核对位置。
 * 地址与参数由本函数按 BV 号与分 P 重建，只放行 https 的 bilibili.com 视频页。
 */
export async function openBilibiliVideo(url: string, startSeconds?: number): Promise<void> {
  const target = new URL(url);
  const bvid = target.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1];
  const page = Number(target.searchParams.get('p') || '1');
  if (target.protocol !== 'https:' ||
    !['bilibili.com', 'www.bilibili.com'].includes(target.hostname) ||
    !bvid || !Number.isSafeInteger(page) || page < 1) {
    throw new Error('原视频地址不合法');
  }
  const query = new URLSearchParams();
  if (page > 1) query.set('p', String(page));
  const start = Math.floor(startSeconds ?? 0);
  if (start > 0) query.set('t', String(start));
  const search = query.toString();
  await openExternalUrl(`https://www.bilibili.com/video/${bvid}${search ? `?${search}` : ''}`);
}
