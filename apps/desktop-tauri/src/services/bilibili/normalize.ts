/** 展示链接、稳定身份与已归一化合集预览投影；外部响应归一化只在 Rust。 */
import type { CollectionEntry } from './videoCollection';
import type { BilibiliTrack, VideoInfo } from './types';

export function getCanonicalVideoUrl(bvid: string, page?: number): string {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) throw new Error('BV 号格式不合法');
  return `https://www.bilibili.com/video/${bvid}${page && page > 1 ? `?p=${page}` : ''}`;
}
// 旧 CLI 在原生入口切换前仍使用此输入适配；最终引用解析由 Rust 接管。
export function parseVideoReference(source: string): { bvid: string; page: number } {
  const value = source.trim();
  const bvid = value.match(/BV[0-9A-Za-z]{10}/)?.[0];
  if (!bvid) throw new Error('请输入有效的 BV 号或 B 站视频链接');
  let page = 1;
  try {
    const requested = Number(new URL(value).searchParams.get('p') || '1');
    if (Number.isSafeInteger(requested) && requested > 0) page = requested;
  } catch {
    const requested = Number(value.match(/[-_/][pP](\d+)\s*$/)?.[1]);
    if (Number.isSafeInteger(requested) && requested > 0) page = requested;
  }
  return { bvid, page };
}
export function getMediaTrackKey(track: BilibiliTrack): string {
  return [
    track.id, track.codecFamily, track.codecs.toLowerCase(), track.bandwidth,
    track.width ?? '', track.height ?? '', track.frameRate ?? '',
  ].join(':');
}
export function buildCollectionVideoInfo(entry: CollectionEntry): VideoInfo | null {
  const p = entry.preview;
  if (!p) return null;
  return {
    aid: p.aid, bvid: entry.bvid, canonicalUrl: getCanonicalVideoUrl(entry.bvid),
    title: entry.title, coverUrl: p.coverUrl, owner: p.owner,
    description: p.description,
    publishedAt: p.publishedAt ? new Date(p.publishedAt * 1000).toISOString() : undefined,
    durationSeconds: p.durationSeconds, parts: p.parts.map((part) => ({ ...part })),
    initialPartCid: p.parts[0].cid,
  };
}
