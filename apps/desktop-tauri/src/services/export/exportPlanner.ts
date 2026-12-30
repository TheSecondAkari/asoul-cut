/** 计划类型与 Rust 校验适配；前端不再重复媒体计划算法。 */
import { call } from '../../platform/tauri/ipc';
import type { BilibiliSubtitle, ExportSelection, SubtitleSourceKind } from '../bilibili/types';
import type { ClipBoundaryOptions, ClipTrackPlan } from '../media/sidx';

export type DownloadScope = 'clip' | 'full';
export type OutputKind = 'video' | 'audio' | 'subtitle' | 'danmaku';
export function isMediaOutput(kind: OutputKind): boolean {
  return kind === 'video' || kind === 'audio';
}
export type CompanionSubtitlePlan = {
  id: string; language: string; label: string; sourceKind: SubtitleSourceKind;
};
/** 附带弹幕标记；后端只关心该对象是否存在。 */
export type CompanionDanmakuPlan = Record<string, never>;
export type ExportPlan = {
  scope: DownloadScope;
  outputKind: OutputKind;
  selection: ExportSelection;
  range?: { startSeconds: number; endSeconds: number; durationSeconds: number };
  videoTrackPlan?: ClipTrackPlan;
  plannedDurationSeconds: number;
  estimatedBytes: number;
  outputExtension: 'mp4' | 'm4a' | 'flac' | 'srt' | 'xml';
  sourceUrl: string;
  companionSubtitle?: CompanionSubtitlePlan;
  companionDanmaku?: CompanionDanmakuPlan;
};
export type ExportPlanInput = {
  scope: DownloadScope; outputKind: OutputKind; selection: ExportSelection;
  startSeconds?: number; endSeconds?: number; durationSeconds?: number;
  clipBoundaries?: ClipBoundaryOptions;
  companionSubtitle?: BilibiliSubtitle;
  companionDanmaku?: CompanionDanmakuPlan;
};
export function createExportPlan(input: ExportPlanInput): Promise<ExportPlan> {
  return call('create_export_plan', { input });
}
