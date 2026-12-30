/**
 * 任务执行链的错误归一化与中止断言。
 * 服务范围：hooks/useDownloadTasks（下载/恢复/持久化失败文案、任务链中止保护）。
 */

/** 任意异常转为可展示的错误文案：Error 取 message，其余回退固定文案。 */
export function getTaskError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return '下载任务失败';
}

/**
 * 任务链继续执行前的中止断言：controller 已 abort 时抛 AbortError，
 * 阻止恢复后的陈旧回调继续写入任务状态。
 */
export function assertControllerActive(controller: AbortController): void {
  if (controller.signal.aborted) {
    const error = new Error('任务执行已中止');
    error.name = 'AbortError';
    throw error;
  }
}
