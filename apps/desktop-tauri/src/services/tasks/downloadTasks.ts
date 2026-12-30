/** GUI 展示快照与原生任务服务；记录/配方校验、保留策略和队列规则在 Rust。 */
import { call, NativeError } from '../../platform/tauri/ipc';
import type { BilibiliTrack } from '../bilibili/types';
import type { ExportProgress, ExportResult } from '../export/exportClip';
import type { CompanionDanmakuPlan, ExportPlan } from '../export/exportPlanner';
import { isDownloadDraft, normalizeStoredDraft, type DownloadDraft } from './downloadDrafts';

export type DownloadTaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed';
export type DownloadTaskContext = { namespace: string; version: 1; caseId?: string };
export type DownloadTaskRecipe = {
  version: 3; bvid: string; cid: number; page: number;
  scope: ExportPlan['scope']; outputKind: ExportPlan['outputKind'];
  qualityId?: number; videoTrackKey?: string; audioId?: number; audioTrackKey?: string;
  subtitleId?: string; subtitleLanguage?: string;
  companionSubtitle?: { id?: string; language?: string };
  companionDanmaku?: CompanionDanmakuPlan;
  range?: { startSeconds: number; endSeconds: number };
  outputDirectory: string; outputFilename: string; workspaceRoot: string;
  context?: DownloadTaskContext;
};
export type DownloadTask = {
  draft?: DownloadDraft; executionStarted?: boolean;
  id: string; status: DownloadTaskStatus; createdAt: string; updatedAt: string;
  title: string; bvid: string; ownerName: string; coverUrl: string; sourceUrl: string;
  partLabel: string; scope: ExportPlan['scope']; outputKind: ExportPlan['outputKind'];
  qualityLabel?: string; audioLabel?: string; subtitleLabel?: string; rangeLabel: string;
  outputDirectory: string; outputFilename: string; workspaceRoot: string;
  outputExtension: ExportPlan['outputExtension']; estimatedBytes: number;
  progress: ExportProgress; context?: DownloadTaskContext; recipe?: DownloadTaskRecipe;
  result?: ExportResult; error?: string;
};
export type DownloadTaskInput = {
  plan: ExportPlan; outputDirectory: string; outputFilename: string; context?: DownloadTaskContext;
};
export function describeAudioTrack(track: BilibiliTrack): string {
  return `${track.codecFamily === 'flac' ? 'Hi-Res FLAC' : track.codecFamily === 'ec3' ? '杜比全景声 EC-3' : 'AAC'} · ${Math.round(track.bandwidth / 1000)} kbps`;
}
export function createDownloadTask(input: DownloadTaskInput, workspaceRoot: string): Promise<DownloadTask> {
  return call('create_download_task', { input, workspaceRoot });
}
export async function loadDownloadHistory(): Promise<{ tasks: DownloadTask[]; drafts: DownloadDraft[] }> {
  const history = await call<{ tasks: DownloadTask[]; drafts: unknown[] }>('load_download_history');
  return {
    tasks: history.tasks.map((t) => ({
      ...t, draft: isDownloadDraft(t.draft) ? normalizeStoredDraft(t.draft) : undefined,
    })),
    drafts: history.drafts.filter(isDownloadDraft).map(normalizeStoredDraft),
  };
}
export async function loadDownloadTasks(): Promise<DownloadTask[]> {
  return (await loadDownloadHistory()).tasks;
}
export async function loadDownloadDrafts(): Promise<DownloadDraft[]> {
  return (await loadDownloadHistory()).drafts;
}
export async function saveDownloadTasks(tasks: DownloadTask[], drafts?: DownloadDraft[]): Promise<void> {
  await call('save_download_history', { tasks, drafts: drafts ?? await loadDownloadDrafts() });
}
export function nextDownloadTask(tasks: DownloadTask[], excluded: string[]): Promise<string | null> {
  return call('next_download_task', { tasks: tasks.map(({ id, status }) => ({ id, status })), excluded });
}
export type TaskAction = 'pause' | 'resume' | 'retry' | 'start' | 'restored' | 'complete' | 'failure' | 'cleanupFailure';
export function transitionDownloadTask(
  task: DownloadTask, action: TaskAction,
  details: { code?: string; message?: string; result?: ExportResult } = {}
): Promise<Partial<DownloadTask>> {
  return call('transition_download_task', { input: { task, action, ...details } });
}
export function validateTaskWithdrawal(task: DownloadTask, drafts: DownloadDraft[]): Promise<void> {
  return call('validate_task_withdrawal', { task, drafts });
}
export function taskErrorCode(error: unknown): string {
  return error instanceof NativeError ? error.code : error instanceof Error && error.name === 'AbortError' ? 'CANCELLED' : 'NATIVE_ERROR';
}
