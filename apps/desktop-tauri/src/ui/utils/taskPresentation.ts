/**
 * 下载任务的展示文案与进度派生。
 * 服务范围：TaskCenter/TaskRow 任务状态徽标、进度条百分比与进度详情文本。
 */
import type {
  DownloadTask,
  DownloadTaskStatus,
} from '../../services/tasks/downloadTasks';
import { formatBytes } from './format';

/** 任务状态 -> 中文徽标文案。 */
export const statusLabels: Record<DownloadTaskStatus, string> = {
  pending: '排队中',
  running: '下载中',
  paused: '已暂停',
  completed: '已下载',
  failed: '失败',
};

/** 进度条百分比（0-100）；总大小未知时返回 undefined，由 UI 显示不定态动画。 */
export function getProgressPercent(task: DownloadTask): number | undefined {
  const { downloadedBytes, totalBytes } = task.progress;
  if (
    downloadedBytes === undefined ||
    totalBytes === undefined ||
    totalBytes <= 0
  ) {
    return undefined;
  }
  return Math.min(100, Math.max(0, (downloadedBytes / totalBytes) * 100));
}

/** 进度行文案：阶段消息 · 已下/总量 · 速度 · 剩余时间。 */
export function getProgressText(task: DownloadTask): string {
  const { downloadedBytes, totalBytes, bytesPerSecond, etaSeconds } =
    task.progress;
  const details = [task.progress.message];
  if (downloadedBytes !== undefined) {
    details.push(
      totalBytes
        ? `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}`
        : formatBytes(downloadedBytes)
    );
  }
  if (bytesPerSecond && bytesPerSecond > 0) {
    details.push(`${formatBytes(bytesPerSecond)}/s`);
  }
  if (etaSeconds !== undefined && Number.isFinite(etaSeconds)) {
    details.push(
      etaSeconds < 60
        ? `剩余 ${Math.max(1, Math.ceil(etaSeconds))} 秒`
        : `剩余 ${Math.ceil(etaSeconds / 60)} 分钟`
    );
  }
  return details.join(' · ');
}
