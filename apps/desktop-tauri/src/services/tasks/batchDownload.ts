/** 批量选轨由共享内核负责；保留前端展示类型及命名适配。 */
import { call } from '../../platform/tauri/ipc';
import type { BilibiliTrack, PlayablePart, VideoQuality } from '../bilibili/types';
import { normalizeOutputFilename } from '../export/outputNaming';

export type BatchPreferences = {
  outputKind: 'video' | 'audio'; maxHeight: number;
  videoCodec: 'h264' | 'hevc' | 'av1'; audioCodec: 'aac' | 'flac' | 'ec3';
  allowFallback: boolean;
};
export const defaultBatchPreferences: BatchPreferences = {
  outputKind: 'video', maxHeight: 0, videoCodec: 'h264',
  audioCodec: 'aac', allowFallback: true,
};
export type BatchOverride = { quality?: VideoQuality; audio?: BilibiliTrack };
export type BatchMatch = BatchOverride & { reasons: string[]; error?: string };
export function matchBatchTracks(
  playable: PlayablePart, preferences: BatchPreferences, override?: BatchOverride
): Promise<BatchMatch> {
  return call('match_batch_tracks', {
    qualities: playable.qualities, audio: playable.audioTracks,
    preferences, adjusted: override,
  });
}
export function batchPartKey(bvid: string, cid: number): string {
  return `${bvid}:${cid}`;
}
export function batchDirectoryName(title: string): string {
  let name = normalizeOutputFilename(title);
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  return name;
}
export function batchOutputFilename(
  order: number, title: string, page: number, partTitle: string, multiple: boolean
): string {
  return normalizeOutputFilename(
    `${String(order).padStart(3, '0')}${multiple ? `_P${String(page).padStart(2, '0')}` : ''}_${title}${multiple && title !== partTitle ? `_${partTitle}` : ''}`
  );
}
