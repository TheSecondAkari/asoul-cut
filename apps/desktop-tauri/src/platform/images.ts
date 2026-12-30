/** 小型远程图片窄接口；Rust 校验 B 站域名、格式和 4 MiB 上限。 */
import { runJob } from './tauri/ipc';

export type RemoteImage = {
  bytes: number[];
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
};

export function fetchRemoteImage(url: string): Promise<RemoteImage> {
  return runJob('fetch_image', { url });
}
