import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export class NativeError extends Error {
  code: string;
  constructor(error: unknown) {
    const detail =
      typeof error === 'object' && error !== null
        ? (error as { message?: string; code?: string })
        : {};
    super(detail.message || String(error));
    this.code = detail.code || 'NATIVE_ERROR';
    this.name = this.code === 'CANCELLED' ? 'AbortError' : 'NativeError';
  }
}

export async function call<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new NativeError(error);
  }
}

/**
 * 订阅原生事件并返回取消函数。SDK 监听只能存在于 platform/tauri，
 * 其他平台契约（如无头 CLI）经此函数间接订阅。
 */
export async function onNativeEvent<T>(
  event: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const unlisten = await listen<T>(event, (payload) => handler(payload.payload));
  return () => unlisten();
}

export async function runJob<T, P = never>(
  command: string,
  request: object,
  signal?: AbortSignal,
  onProgress?: (progress: P) => void
): Promise<T> {
  if (signal?.aborted) throw new DOMException('任务已停止', 'AbortError');
  const id = await call<string>('reserve_job');
  let unlisten: (() => void) | undefined;
  // Rust 先登记任务，取消才有确定的目标；监听完成后再次检查 AbortSignal。
  const abort = () => {
    void call('cancel_job', { id }).catch(() => undefined);
  };
  try {
    unlisten = onProgress
      ? await listen<P>(`job:${id}`, (event) => onProgress(event.payload))
      : undefined;
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) throw new DOMException('任务已停止', 'AbortError');
    return await call<T>(command, { id, request });
  } finally {
    signal?.removeEventListener('abort', abort);
    unlisten?.();
    await call('release_job', { id }).catch(() => undefined);
  }
}
