/** 小型更新清单网络适配；认证和媒体下载不经前端。 */
import { NativeError, runJob } from './tauri/ipc';
export class HttpRequestError extends Error {
  constructor(
    message: string, public readonly httpStatus: number,
    public readonly retryAfterMs?: number, public readonly retryable = false
  ) {
    super(message);
    this.name = 'HttpRequestError';
  }
}
export async function fetchText(options: {
  url: string; allowedHosts: string[]; maxTimeSeconds?: number; signal?: AbortSignal;
}): Promise<{ httpStatus: number; body: string; responseHeaders: string; retryAfterMs?: number }> {
  const { signal, ...request } = options;
  try {
    return await runJob('fetch_text', request, signal);
  } catch (error) {
    if (error instanceof NativeError && error.code === 'NETWORK_ERROR')
      throw new HttpRequestError(error.message, 0, undefined, true);
    throw error;
  }
}
