/** 短期索引工作区、CDN 下载、解析与清理由共享内核负责。 */
import { runJob } from '../../platform/tauri/ipc';
import type { ClipBoundaryOptions } from '../media/sidx';
import type { BilibiliTrack, VideoInfo, VideoPart } from './types';

export function resolveClipBoundaries(options: {
  video: VideoInfo; part: VideoPart; track: BilibiliTrack;
  kind: 'video' | 'audio'; signal?: AbortSignal;
}): Promise<ClipBoundaryOptions> {
  const { signal, ...request } = options;
  return runJob('resolve_clip_boundaries', request, signal);
}
