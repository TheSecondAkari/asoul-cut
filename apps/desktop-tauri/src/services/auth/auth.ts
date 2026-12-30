/** 用户摘要缓存与 GUI 扫码事件适配；凭据及登录判断只在 Rust 内核。 */
import { call, runJob } from '../../platform/tauri/ipc';

export type LoginUser = { id: number; name: string; avatarUrl: string; isVip: boolean };
export type LoginProgress =
  | { status: 'waiting' | 'scanned'; qrUrl: string; message: string }
  | { status: 'success'; user: LoginUser; message: string };
type NativeLoginProgress = {
  status: 'waiting' | 'scanned' | 'success' | 'expired';
  qrUrl: string | null;
  user: LoginUser | null;
  message: string;
  expiresInSeconds: number;
  requiresHuman: boolean;
};
let user: LoginUser | null = null;
export function getLoginUser(): LoginUser | null { return user; }
export async function logout(): Promise<void> {
  await call('logout_login');
  user = null;
}
export async function restoreLoginSession(): Promise<LoginUser | null> {
  user = await runJob<LoginUser | null>('restore_login', {});
  return user;
}
export async function loginWithQrCode(options: {
  signal?: AbortSignal;
  onProgress: (progress: LoginProgress) => void;
}): Promise<LoginUser> {
  user = await runJob<LoginUser, NativeLoginProgress>('login_qr', {}, options.signal, (event) => {
    if (event.status === 'success' && event.user) {
      options.onProgress({ status: 'success', user: event.user, message: event.message });
    } else if ((event.status === 'waiting' || event.status === 'scanned') && event.qrUrl) {
      options.onProgress({ status: event.status, qrUrl: event.qrUrl, message: event.message });
    }
  });
  return user;
}
