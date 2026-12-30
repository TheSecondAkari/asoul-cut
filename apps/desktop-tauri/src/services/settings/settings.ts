import {
  readStoredData,
  writeStoredData,
} from '../../platform/storage';
import {
  defaultBatchPreferences,
  type BatchPreferences,
} from '../tasks/batchDownload';
import { currentAppVersion } from '../updates/updateCheck';

export type SubtitleLanguagePref = 'auto' | 'zh' | 'en' | 'ja' | 'original';

/** 主产物成功后顺带导出的附加项默认（GUI 全局设置；CLI 不读取）。 */
export type ExportCompanionSettings = {
  subtitle: {
    enabled: boolean;
    language: SubtitleLanguagePref;
  };
  danmaku: {
    enabled: boolean;
  };
};

export type DesktopSettings = {
  qualityPreferences: BatchPreferences;
  defaultDownloadDirectory: string | null;
  temporaryDirectory: string | null;
  // Windows 绿色版：上次启动时的程序目录结构路径，用于检测整包移动；
  // null 表示尚未记录（首次启动或非 Windows release）。
  lastPortableRoot: string | null;
  // 用户在移动检测弹窗勾选后，后续移动静默跟随，不再询问。
  autoFollowPortableRoot: boolean;
  // 保留历史确认标记供 CLI 读取；GUI 还须核对手动确认的应用版本。
  disclaimerAccepted: boolean;
  disclaimerAcceptedVersion: string | null;
  exportCompanions: ExportCompanionSettings;
};

const settingsKey = 'desktop-settings-v2';
export const defaultSettings: DesktopSettings = {
  qualityPreferences: { ...defaultBatchPreferences },
  defaultDownloadDirectory: null,
  temporaryDirectory: null,
  lastPortableRoot: null,
  autoFollowPortableRoot: false,
  disclaimerAccepted: false,
  disclaimerAcceptedVersion: null,
  exportCompanions: {
    subtitle: { enabled: false, language: 'auto' },
    danmaku: { enabled: false },
  },
};

export async function loadSettings(): Promise<DesktopSettings> {
  const stored = await readStoredData(settingsKey);
  if (!stored) {
    return defaultSettings;
  }

  try {
    const value = JSON.parse(stored) as Partial<DesktopSettings>;
    return {
      qualityPreferences: normalizeQualityPreferences(value.qualityPreferences),
      defaultDownloadDirectory:
        typeof value.defaultDownloadDirectory === 'string' &&
        value.defaultDownloadDirectory.trim()
          ? value.defaultDownloadDirectory
          : null,
      temporaryDirectory:
        typeof value.temporaryDirectory === 'string' &&
        value.temporaryDirectory.trim()
          ? value.temporaryDirectory
          : null,
      lastPortableRoot:
        typeof value.lastPortableRoot === 'string' &&
        value.lastPortableRoot.trim()
          ? value.lastPortableRoot
          : null,
      autoFollowPortableRoot: value.autoFollowPortableRoot === true,
      disclaimerAccepted: value.disclaimerAccepted === true,
      disclaimerAcceptedVersion:
        typeof value.disclaimerAcceptedVersion === 'string'
          ? value.disclaimerAcceptedVersion
          : null,
      exportCompanions: normalizeExportCompanions(value.exportCompanions),
    };
  } catch {
    return defaultSettings;
  }
}

/** 旧布尔记录或其他版本的确认均不能跳过当前版本的 GUI 声明弹窗。 */
export function hasAcceptedCurrentDisclaimer(
  settings: Pick<
    DesktopSettings,
    'disclaimerAccepted' | 'disclaimerAcceptedVersion'
  >
): boolean {
  return (
    settings.disclaimerAccepted &&
    settings.disclaimerAcceptedVersion === currentAppVersion()
  );
}

const subtitleLanguagePrefs: SubtitleLanguagePref[] = [
  'auto',
  'zh',
  'en',
  'ja',
  'original',
];

export function normalizeExportCompanions(
  value?: Partial<ExportCompanionSettings>
): ExportCompanionSettings {
  const subtitleLanguage = value?.subtitle?.language;
  return {
    subtitle: {
      enabled: value?.subtitle?.enabled === true,
      language: subtitleLanguagePrefs.includes(
        subtitleLanguage as SubtitleLanguagePref
      )
        ? (subtitleLanguage as SubtitleLanguagePref)
        : 'auto',
    },
    danmaku: {
      enabled: value?.danmaku?.enabled === true,
    },
  };
}

export function normalizeQualityPreferences(
  value?: Partial<BatchPreferences>
): BatchPreferences {
  return {
    outputKind: 'video',
    maxHeight: [0, 2160, 1080, 720, 480, 360].includes(value?.maxHeight ?? -1)
      ? value!.maxHeight!
      : 0,
    videoCodec: ['h264', 'hevc', 'av1'].includes(value?.videoCodec ?? '')
      ? value!.videoCodec!
      : 'h264',
    audioCodec: ['aac', 'flac', 'ec3'].includes(value?.audioCodec ?? '')
      ? value!.audioCodec!
      : 'aac',
    allowFallback: value?.allowFallback !== false,
  };
}

export async function saveSettings(settings: DesktopSettings): Promise<void> {
  await writeStoredData(settingsKey, JSON.stringify(settings));
}
