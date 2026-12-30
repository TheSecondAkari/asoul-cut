/** 更新清单的纯校验和平台选择；网络与持久化由 updateCheck 负责。 */
export type PlatformKey =
  | 'win-x64'
  | 'darwin-x64'
  | 'darwin-arm64'
  | 'darwin-universal';
export type UpdateManifest = {
  version: string;
  mandatory: boolean;
  publishedAt?: string;
  releaseNotes: string[];
  releaseNotesUrl?: string;
  downloads: Partial<Record<PlatformKey, string>>;
  sha256: Partial<Record<PlatformKey, string>>;
};

function parseVersion(value: string): number[] | null {
  const match = value
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  const parts = [match[1], match[2] ?? '0', match[3] ?? '0'].map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}
export function isNewerVersion(candidate: string, current: string): boolean {
  return (compareVersions(candidate, current) ?? 0) > 0;
}

function isHttps(value: string, host?: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!host || url.hostname === host)
    );
  } catch {
    return false;
  }
}

const platformKeys: PlatformKey[] = [
  'win-x64',
  'darwin-x64',
  'darwin-arm64',
  'darwin-universal',
];
function normalizeMap(
  value: unknown,
  valid: (text: string) => boolean
): Partial<Record<PlatformKey, string>> {
  if (!value || typeof value !== 'object') return {};
  const map = value as Record<string, unknown>;
  const result: Partial<Record<PlatformKey, string>> = {};
  for (const key of platformKeys) {
    const text = map[key];
    if (typeof text === 'string' && valid(text.trim()))
      result[key] = text.trim();
  }
  return result;
}

export function normalizeManifest(raw: string): UpdateManifest {
  const value = JSON.parse(raw) as Record<string, unknown>;
  if (!value || typeof value !== 'object' || value.channel !== 'tauri')
    throw new Error('更新清单不属于 Tauri 客户端');
  const version = String(value.version ?? '').trim();
  if (!parseVersion(version)) throw new Error('清单版本号不合法');
  const notes = Array.isArray(value.releaseNotes)
    ? value.releaseNotes
    : typeof value.releaseNotes === 'string'
    ? value.releaseNotes.split(/\r?\n/)
    : [];
  return {
    version,
    mandatory: value.mandatory === true,
    publishedAt:
      typeof value.publishedAt === 'string'
        ? value.publishedAt.trim() || undefined
        : undefined,
    releaseNotes: notes.map((line) => String(line).trim()).filter(Boolean),
    releaseNotesUrl:
      typeof value.releaseNotesUrl === 'string' &&
      isHttps(value.releaseNotesUrl.trim())
        ? value.releaseNotesUrl.trim()
        : undefined,
    downloads: normalizeMap(value.downloads, (text) =>
      isHttps(text, 'gitee.com')
    ),
    sha256: normalizeMap(value.sha256, (text) => /^[a-f0-9]{64}$/i.test(text)),
  };
}

/** Hash 必须跟随实际选中的下载键，禁止地址和校验值分别回退。 */
export function selectDownloadKey(
  manifest: UpdateManifest,
  os: string,
  arch: string
): PlatformKey | null {
  const key =
    os === 'Windows'
      ? arch === 'x86_64'
        ? 'win-x64'
        : null
      : os === 'Darwin'
      ? arch === 'aarch64'
        ? 'darwin-arm64'
        : 'darwin-x64'
      : null;
  if (key && manifest.downloads[key]) return key;
  if (os === 'Darwin' && manifest.downloads['darwin-universal'])
    return 'darwin-universal';
  return null;
}
