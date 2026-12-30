/** 原生导出用例适配：GUI 仅传意图与接收进度，不下载或处理媒体。 */
import { call, runJob } from '../../platform/tauri/ipc';
import { removePathWithRetry } from '../../platform/filesystem';
import type { ExportPlan } from './exportPlanner';

export type ExportStage = 'preparing' | 'indexing' | 'downloading' | 'processing' | 'verifying' | 'completed';
export type ExportProgress = {
  stage: ExportStage; message: string; downloadedBytes?: number; totalBytes?: number;
  bytesPerSecond?: number; etaSeconds?: number;
};
export type ExportResult = {
  title: string; bvid: string; scope: ExportPlan['scope']; outputKind: ExportPlan['outputKind'];
  outputPath: string; durationSeconds: number; sourceBytes: number; mediaDescription: string;
  subtitlePath?: string; subtitleLabel?: string; danmakuXmlPath?: string; danmakuAssPath?: string;
  companionWarnings?: string[];
};
export type ExportTaskOptions = {
  taskId: string; plan: ExportPlan; outputDirectory: string; outputFilename: string;
  workspaceRoot: string; signal?: AbortSignal; onProgress?: (progress: ExportProgress) => void;
};
type Event = { type: 'progress'; data: ExportProgress } |
  { type: 'tool'; data: { source: 'bundled' | 'system'; path: string; version: string } };

export function exportDownloadTask(options: ExportTaskOptions): Promise<ExportResult> {
  const { plan, signal, onProgress } = options;
  return runJob<ExportResult, Event>('export_task', {
    // 只传导出必需字段：调用方可能复用建卡输入，其中 context 属于任务卡元数据，
    // 由 create_download_task 保存，导出请求不接受无关字段。
    taskId: options.taskId,
    outputDirectory: options.outputDirectory,
    outputFilename: options.outputFilename,
    workspaceRoot: options.workspaceRoot,
    input: {
      scope: plan.scope, outputKind: plan.outputKind, selection: plan.selection,
      startSeconds: plan.range?.startSeconds, endSeconds: plan.range?.endSeconds,
      durationSeconds: plan.range?.durationSeconds,
      companionSubtitle: plan.companionSubtitle ? { ...plan.companionSubtitle, url: '' } : undefined,
      companionDanmaku: plan.companionDanmaku,
    },
  }, signal, (event) => { if (event.type === 'progress') onProgress?.(event.data); });
}
export async function removeDownloadTaskArtifacts(workspaceRoot: string, taskId: string): Promise<void> {
  await call('remove_task_artifacts', { workspaceRoot, taskId });
}
/** DEV 回归的成品删除，调用方核对 devreg- 前缀。 */
export function removeDownloadOutputFile(outputPath: string): Promise<void> {
  return removePathWithRetry(outputPath);
}
