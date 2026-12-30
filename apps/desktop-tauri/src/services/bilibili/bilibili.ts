/** Rust 元数据用例的窄适配；API、认证、门控、分页与归一化不在前端执行。 */
import { runJob } from '../../platform/tauri/ipc';
import type { PlayablePart, VideoInfo, VideoPart } from './types';
import type { VideoCollection } from './videoCollection';

export type {
  BilibiliTrack, BilibiliSubtitle, SubtitleSourceKind, VideoInfo, VideoPart,
  VideoQuality, QualityAccess, PlayablePart, ExportSelection,
} from './types';
export { getCanonicalVideoUrl, getMediaTrackKey, buildCollectionVideoInfo } from './normalize';
export { resolveClipBoundaries } from './clipBoundaries';

export function resolveVideoInfo(options: { source: string; signal?: AbortSignal }): Promise<VideoInfo> {
  return runJob('resolve_video', { source: options.source }, options.signal);
}
export function resolvePlayablePart(options: {
  video: VideoInfo; part: VideoPart; signal?: AbortSignal;
  includeSubtitles?: boolean; allowEmptyVideo?: boolean;
}): Promise<PlayablePart> {
  const { signal, ...request } = options;
  return runJob('resolve_playable', request, signal);
}
export function resolveCollectionByReference(source: string, signal?: AbortSignal,
  onProgress?: (count: number, total: number) => void): Promise<VideoCollection> {
  return runJob<VideoCollection, [number, number]>('resolve_collection', { source }, signal,
    (p) => onProgress?.(...p));
}
export function resolveCollection(collection: VideoCollection, signal?: AbortSignal,
  onProgress?: (count: number, total: number) => void): Promise<VideoCollection> {
  return runJob<VideoCollection, [number, number]>('resolve_collection', { collection }, signal,
    (p) => onProgress?.(...p));
}
