/** 更新检查 IO：拉取独立 Tauri 清单、保存提示状态、打开下载页；不自动替换应用。 */
import { fetchText } from '../../platform/download';
import { runtime } from '../../platform/runtime';
import { openExternalUrl } from '../../platform/shell';
import { readStoredData, writeStoredData } from '../../platform/storage';
import {
  normalizeManifest,
  selectDownloadKey,
  type UpdateManifest,
} from './manifest';

export { compareVersions, isNewerVersion } from './manifest';
export type { PlatformKey, UpdateManifest } from './manifest';

// 新旧客户端独立文件；发布工具只更新 update-tauri.json，绝不覆盖旧 update.json。
const updateManifestUrl =
  'https://gitee.com/TheSecondAkari/asoul-cut-desktop-info/raw/master/update-tauri.json';
const updateHosts = ['gitee.com', 'raw.giteeusercontent.com'];
const stateStorageKey = 'desktop-update-state-v1';
export const updateCheckIntervalMs = 5 * 24 * 60 * 60 * 1000;
export type UpdateCheckState = {
  /** 只有拿到合法清单才推进，失败后下次启动重试。 */
  lastCheckedAt: number | null;
  knownVersion: string | null;
};
const defaultState: UpdateCheckState = {
  lastCheckedAt: null,
  knownVersion: null,
};

export function currentAppVersion(): string {
  return runtime.version;
}
export function isUpdateCheckDue(
  state: UpdateCheckState,
  now = Date.now()
): boolean {
  return (
    state.lastCheckedAt === null ||
    now - state.lastCheckedAt >= updateCheckIntervalMs
  );
}
export async function loadUpdateCheckState(): Promise<UpdateCheckState> {
  const stored = await readStoredData(stateStorageKey);
  if (!stored) return { ...defaultState };
  try {
    const value = JSON.parse(stored) as Partial<UpdateCheckState>;
    return {
      lastCheckedAt:
        Number.isSafeInteger(value.lastCheckedAt) &&
        (value.lastCheckedAt as number) > 0
          ? (value.lastCheckedAt as number)
          : null,
      knownVersion:
        typeof value.knownVersion === 'string'
          ? value.knownVersion.trim() || null
          : null,
    };
  } catch {
    return { ...defaultState };
  }
}
export async function saveUpdateCheckState(
  state: UpdateCheckState
): Promise<void> {
  await writeStoredData(stateStorageKey, JSON.stringify(state));
}
export async function fetchUpdateManifest(
  signal?: AbortSignal
): Promise<UpdateManifest> {
  const response = await fetchText({
    url: updateManifestUrl,
    allowedHosts: updateHosts,
    maxTimeSeconds: 12,
    signal,
  });
  if (response.httpStatus !== 200)
    throw new Error(`服务端返回 HTTP ${response.httpStatus}`);
  return normalizeManifest(response.body);
}
export function resolvePlatformDownload(
  manifest: UpdateManifest
): string | null {
  const key = selectDownloadKey(manifest, runtime.os, runtime.arch);
  return key ? manifest.downloads[key] ?? null : null;
}
export function resolvePlatformSha256(manifest: UpdateManifest): string | null {
  const key = selectDownloadKey(manifest, runtime.os, runtime.arch);
  return key ? manifest.sha256[key] ?? null : null;
}
export async function openReleaseNotes(url: string): Promise<void> {
  await openExternalUrl(url);
}
export async function openPlatformDownload(url: string): Promise<void> {
  const target = new URL(url);
  if (
    target.protocol !== 'https:' ||
    target.hostname !== 'gitee.com' ||
    target.username ||
    target.password
  )
    throw new Error('下载地址不合法');
  await openExternalUrl(target.href);
}
