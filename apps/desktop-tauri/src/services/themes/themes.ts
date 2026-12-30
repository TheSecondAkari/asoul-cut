/** 主题持久化与资源生命周期；导入图片复制到应用数据目录，不依赖原图位置。 */
import { readStoredData, writeStoredData } from '../../platform/storage';
import { runtime } from '../../platform/runtime';
import {
  createDirectory,
  getApplicationDataDirectory,
  joinPath,
  pathExists,
  readBinaryFile,
  writeBinaryFile,
  moveFile,
  removePathWithRetry,
} from '../../platform/filesystem';
import {
  defaultAppearance,
  normalizeAppearance as normalizeAppearanceForPlatform,
  validAsset,
  type Appearance,
  type SavedTheme,
  type ThemeState,
} from './appearance';
export { defaultAppearance, supportedAppearanceScopes } from './appearance';
export type { Appearance, SavedTheme, ThemeState } from './appearance';

/** 存储恢复、配置导入及编辑统一按当前平台收敛，防止隐藏选项仍生效。 */
export function normalizeAppearance(value: unknown): Appearance {
  return normalizeAppearanceForPlatform(value, runtime.os);
}

const key = 'desktop-themes-v1';
async function rootDirectory() {
  const root = await joinPath(await getApplicationDataDirectory(), 'themes');
  if (!(await pathExists(root))) await createDirectory(root);
  return root;
}
async function assetPath(asset: string) {
  if (!validAsset.test(asset)) throw new Error('主题素材引用无效');
  return joinPath(await rootDirectory(), ...asset.split('/'));
}
export async function loadThemeState(): Promise<ThemeState> {
  const raw = await readStoredData(key);
  if (!raw) return { current: { ...defaultAppearance }, saved: [] };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const saved: SavedTheme[] = [];
    const items = Array.isArray(value.saved)
      ? (value.saved as unknown[])
      : [];
    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      if (
        typeof item.id !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(item.id) ||
        typeof item.name !== 'string' ||
        typeof item.createdAt !== 'string' ||
        typeof item.usedAt !== 'string'
      )
        continue;
      saved.push({
        id: item.id,
        name: item.name.slice(0, 60),
        createdAt: item.createdAt,
        usedAt: item.usedAt,
        appearance: normalizeAppearance(item.appearance),
      });
    }
    const activeId =
      typeof value.activeId === 'string' &&
      saved.some((t) => t.id === value.activeId)
        ? value.activeId
        : undefined;
    return {
      current: normalizeAppearance(value.current),
      saved,
      custom: value.custom === true,
      activeId,
    };
  } catch {
    // 仅防御存储 JSON 物理损坏；字段级非法值由 normalizeAppearance 收敛。
    return { current: { ...defaultAppearance }, saved: [] };
  }
}
export async function saveThemeState(state: ThemeState): Promise<void> {
  await writeStoredData(key, JSON.stringify(state));
}
export async function readThemeAsset(asset: string): Promise<Blob> {
  const path = await assetPath(asset);
  const bytes = await readBinaryFile(path);
  if (bytes.byteLength > 12 * 1024 ** 2) throw new Error('图片超过 12 MB');
  return new Blob([bytes], {
    type: asset.endsWith('.jpg')
      ? 'image/jpeg'
      : asset.endsWith('.png')
      ? 'image/png'
      : 'image/webp',
  });
}
async function validateImage(blob: Blob) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type) ||
    blob.size > 12 * 1024 ** 2
  )
    throw new Error('请选择 12 MB 以内的 PNG、JPEG 或 WebP');
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('无法读取图片'));
      img.src = url;
    });
    if (
      !img.naturalWidth ||
      img.naturalWidth > 8192 ||
      img.naturalHeight > 8192 ||
      img.naturalWidth * img.naturalHeight > 32_000_000
    )
      throw new Error('图片尺寸不能超过 8192 像素或 3200 万像素');
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function importThemeImage(
  blob: Blob,
  kind: 'background' | 'mascot'
): Promise<string> {
  await validateImage(blob);
  const id = crypto.randomUUID();
  const root = await rootDirectory();
  const staging = await joinPath(root, `${id}.tmp`);
  const extension =
    blob.type === 'image/png'
      ? 'png'
      : blob.type === 'image/jpeg'
      ? 'jpg'
      : 'webp';
  try {
    await createDirectory(staging);
    await writeBinaryFile(
      await joinPath(staging, `${kind}.${extension}`),
      await blob.arrayBuffer()
    );
    await moveFile(staging, await joinPath(root, id));
    return `${id}/${kind}.${extension}`;
  } catch (error) {
    await removePathWithRetry(staging).catch(() => undefined);
    throw error;
  }
}
export async function cloneThemeAssets(
  appearance: Appearance,
  id: string
): Promise<Appearance> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('主题 ID 无效');
  if (!appearance.backgroundAsset && !appearance.mascotAsset)
    return { ...appearance };
  const root = await rootDirectory();
  const staging = await joinPath(root, `${id}.tmp`);
  const next = { ...appearance };
  try {
    await createDirectory(staging);
    for (const field of ['backgroundAsset', 'mascotAsset'] as const) {
      const asset = appearance[field];
      if (!asset) continue;
      const blob = await readThemeAsset(asset);
      const filename = asset.split('/')[1];
      await writeBinaryFile(
        await joinPath(staging, filename),
        await blob.arrayBuffer()
      );
      next[field] = `${id}/${filename}`;
    }
    await moveFile(staging, await joinPath(root, id));
    return next;
  } catch (error) {
    await removePathWithRetry(staging).catch(() => undefined);
    throw error;
  }
}
export async function removeThemeDirectory(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('主题 ID 无效');
  await removePathWithRetry(await joinPath(await rootDirectory(), id));
}

// Remove only resource directories no longer referenced by either current appearance or library.
export async function cleanupThemeAssets(
  previous: ThemeState,
  next: ThemeState
) {
  const refs = (state: ThemeState) =>
    new Set(
      [state.current, ...state.saved.map((t) => t.appearance)]
        .flatMap((a) => [a.backgroundAsset, a.mascotAsset])
        .filter((v): v is string => Boolean(v))
        .map((a) => a.split('/')[0])
    );
  const keep = refs(next);
  for (const id of refs(previous))
    if (!keep.has(id)) await removeThemeDirectory(id);
}
