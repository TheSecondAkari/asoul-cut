/**
 * 回归面板运行时工具：批量间隔等待、任务归属识别与产物清理安全校验。
 * 服务范围：dev/DevRegression 的批量循环与“清理回归任务与产物”。
 */
import type { DownloadTask } from '../../services/tasks/downloadTasks';
import { runtime } from '../../platform/runtime';
import {
  BATCH_INTERVAL_MS,
  FILENAME_PREFIX,
  TASK_CONTEXT_NAMESPACE,
  regressionCases,
} from './regressionCases';

const regressionCaseIds = new Set(regressionCases.map((def) => def.id));

/**
 * 可打断的批量间隔等待：代际变化（停止/清理）时最多 100ms 内提前结束，
 * 不必等满 1 秒到检查点，保证停止后导航即时解锁。
 */
export function waitBatchInterval(
  generation: number,
  generationRef: { current: number }
): Promise<void> {
  const started = Date.now();
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (
        generationRef.current !== generation ||
        Date.now() - started >= BATCH_INTERVAL_MS
      ) {
        clearInterval(timer);
        resolve();
      }
    }, 100);
  });
}

/** 识别任务是否为回归任务：context 命名空间/版本/caseId 均合法时返回 caseId，否则 null。 */
export function getRegressionCaseId(task: DownloadTask): string | null {
  const context = task.context;
  if (
    context?.namespace !== TASK_CONTEXT_NAMESPACE ||
    context.version !== 1 ||
    !context.caseId ||
    !regressionCaseIds.has(context.caseId)
  ) {
    return null;
  }
  return context.caseId;
}

/**
 * 清理回归产物前的安全校验：全部成品（含弹幕双文件）必须位于该任务输出目录内，
 * 且文件名以 devreg-<caseId>- 开头，防止误删用户文件。
 */
export function canRemoveRegressionOutput(task: DownloadTask): boolean {
  const caseId = getRegressionCaseId(task);
  const outputPath = task.result?.outputPath;
  if (!caseId || !outputPath) return false;
  const outputPaths = task.outputKind === 'danmaku'
    ? [outputPath, task.result?.danmakuXmlPath, task.result?.danmakuAssPath]
    : [outputPath];
  const normalize = (value: string) => {
    const normalized = value.replaceAll('\\', '/').replace(/\/+$/, '');
    return runtime.os === 'Windows' ? normalized.toLowerCase() : normalized;
  };
  const normalizedDirectory = normalize(task.outputDirectory);
  return outputPaths.every((path) => {
    if (!path) return true;
    const normalizedOutputPath = normalize(path);
    const baseName = normalizedOutputPath.split('/').pop() ?? '';
    return (
      normalizedOutputPath.startsWith(`${normalizedDirectory}/`) &&
      baseName.startsWith(`${FILENAME_PREFIX}${caseId}-`)
    );
  });
}
