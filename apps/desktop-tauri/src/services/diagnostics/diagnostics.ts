/**
 * diagnostics —— 诊断日志上报。
 * 服务范围：任务失败与未捕获异常的前端留痕；批量合并、去重与限频，
 * 原生侧再做全局限流与轮转。日志异步追加写，用户关闭/重启应用后仍可导出。
 * 隐私约束：只记录任务 ID、阶段、错误码/消息与本地路径，不记录凭据与签名 URL。
 */
import {
  appendDiagnostics,
  type DiagnosticsEntry,
} from '../../platform/diagnostics';

const DEDUPE_MS = 10_000;
const FLUSH_DELAY_MS = 300;
const MAX_BATCH = 20;
const MAX_TRACKED = 200;

let installed = false;
let pending: DiagnosticsEntry[] = [];
let timer: number | null = null;
const recent = new Map<string, number>();

function keyOf(entry: DiagnosticsEntry): string {
  return [
    entry.level,
    entry.event,
    entry.taskId,
    entry.stage,
    entry.code,
    entry.message,
  ].join('|');
}

function flush(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  if (!pending.length) return;
  const batch = pending;
  pending = [];
  void appendDiagnostics(batch).catch(() => undefined);
}

export function reportDiagnostic(entry: DiagnosticsEntry): void {
  const now = Date.now();
  const key = keyOf(entry);
  const seen = recent.get(key);
  if (seen !== undefined && now - seen < DEDUPE_MS) return;
  if (recent.size >= MAX_TRACKED) {
    for (const [stale, at] of recent) {
      if (now - at >= DEDUPE_MS) recent.delete(stale);
    }
  }
  recent.set(key, now);
  pending.push(entry);
  if (pending.length >= MAX_BATCH) {
    flush();
  } else if (timer === null) {
    timer = window.setTimeout(flush, FLUSH_DELAY_MS);
  }
}

function describe(reason: unknown): string {
  if (reason instanceof Error) {
    return `${reason.name}: ${reason.message}`;
  }
  if (typeof reason === 'string') {
    return reason;
  }
  try {
    return JSON.stringify(reason) ?? String(reason);
  } catch {
    return String(reason);
  }
}

/**
 * 捕获 React 渲染之外的异常。AbortError 表示用户取消或任务中止，
 * 属于正常控制流，不写入日志。
 */
export function installGlobalDiagnostics(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('error', (event) => {
    const error = event.error as Error | null | undefined;
    if (error?.name === 'AbortError') return;
    const where = event.filename
      ? ` source=${event.filename}:${event.lineno}:${event.colno}`
      : '';
    reportDiagnostic({
      level: 'ERROR',
      event: 'ui.error',
      message: `${event.message || describe(error)}${where}`,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (event.reason instanceof Error && event.reason.name === 'AbortError') {
      return;
    }
    reportDiagnostic({
      level: 'ERROR',
      event: 'ui.rejection',
      message: describe(event.reason),
    });
  });
}
