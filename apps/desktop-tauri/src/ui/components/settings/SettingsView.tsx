/**
 * SettingsView —— “设置”页：全局质量/编码偏好与默认下载、临时文件目录。
 * 服务范围：App 设置视图；偏好与目录的持久化由 App 负责，本组件只展示与回调。
 * 页面名由左侧导航承载；卡片内仅保留“下载偏好”小标题，不再有页面级大标题。
 */
import { FolderOpen, RotateCcw, ScrollText, Settings } from 'lucide-react';
import type { BatchPreferences } from '../../../services/tasks/batchDownload';
import type {
  ExportCompanionSettings,
  SubtitleLanguagePref,
} from '../../../services/settings/settings';
import type { UpdateManifest } from '../../../services/updates/updateCheck';
import type { ManualCheckStatus } from '../../hooks/useUpdateCheck';
import { Button } from '../common/Button';
import { Select, type SelectOption } from '../common/Select';
import { Tooltip } from '../common/Tooltip';
import { VersionUpdate } from './VersionUpdate';
import { AdvancedSettings } from './AdvancedSettings';
import { DiagnosticsEntry } from './DiagnosticsEntry';
import './index.css';

const QUALITY_OPTIONS: SelectOption[] = [
  { value: '0', label: '最高可用' },
  { value: '2160', label: '最高到 4K' },
  { value: '1080', label: '最高到 1080P' },
  { value: '720', label: '最高到 720P' },
  { value: '480', label: '最高到 480P' },
  { value: '360', label: '最高到 360P' },
];
const VIDEO_CODEC_OPTIONS: SelectOption[] = [
  { value: 'h264', label: 'H.264 优先' },
  { value: 'hevc', label: 'HEVC 优先' },
  { value: 'av1', label: 'AV1 优先' },
];
const AUDIO_CODEC_OPTIONS: SelectOption[] = [
  { value: 'aac', label: 'AAC 最高码率' },
  { value: 'flac', label: 'FLAC 优先' },
  { value: 'ec3', label: '杜比 EC-3 优先' },
];
const FALLBACK_OPTIONS: SelectOption[] = [
  { value: 'true', label: '自动选择可用轨道' },
  { value: 'false', label: '不回退，手动选择' },
];
const SUBTITLE_LANGUAGE_OPTIONS: SelectOption[] = [
  { value: 'auto', label: '自动（中文优先）' },
  { value: 'zh', label: '中文（简体）' },
  { value: 'en', label: '英文' },
  { value: 'ja', label: '日文' },
  { value: 'original', label: '视频原声' },
];

export function SettingsView({
  defaultDownloadDirectory,
  temporaryDirectory,
  resolvedWorkspaceRoot,
  saving,
  onChooseDirectory,
  onClearDirectory,
  onChooseTemporaryDirectory,
  onUseDefaultTemporaryDirectory,
  preferences,
  onPreferencesChange,
  companions,
  onCompanionsChange,
  currentVersion,
  updateManifest,
  updateChecking,
  updateManualStatus,
  onCheckUpdate,
  onOpenDisclaimer,
}: {
  preferences: BatchPreferences;
  onPreferencesChange: (value: BatchPreferences) => void;
  companions: ExportCompanionSettings;
  onCompanionsChange: (value: ExportCompanionSettings) => void;
  defaultDownloadDirectory: string | null;
  temporaryDirectory: string | null;
  resolvedWorkspaceRoot: string | null;
  saving: boolean;
  onChooseDirectory: () => void;
  onClearDirectory: () => void;
  onChooseTemporaryDirectory: () => void;
  onUseDefaultTemporaryDirectory: () => void;
  currentVersion: string;
  updateManifest: UpdateManifest | null;
  updateChecking: boolean;
  updateManualStatus: ManualCheckStatus | null;
  onCheckUpdate: () => void;
  onOpenDisclaimer: () => void;
}) {
  return (
    <div className="view-stack">
      <section className="surface settings-view">
        <div className="section-heading">
          <h2>下载偏好</h2>
          <Settings size={18} aria-hidden="true" />
        </div>
        <fieldset className="quality-settings" disabled={saving}>
          <div className="settings-row">
            <strong>画质</strong>
            <Select
              disabled={saving}
              value={String(preferences.maxHeight)}
              options={QUALITY_OPTIONS}
              ariaLabel="画质"
              onChange={(nextValue) =>
                onPreferencesChange({
                  ...preferences,
                  maxHeight: Number(nextValue),
                })
              }
            />
          </div>
          <div className="settings-row">
            <strong>视频编码</strong>
            <Select
              disabled={saving}
              value={preferences.videoCodec}
              options={VIDEO_CODEC_OPTIONS}
              ariaLabel="视频编码"
              onChange={(nextValue) =>
                onPreferencesChange({
                  ...preferences,
                  videoCodec: nextValue as BatchPreferences['videoCodec'],
                })
              }
            />
          </div>
          <div className="settings-row">
            <strong>音频</strong>
            <Select
              disabled={saving}
              value={preferences.audioCodec}
              options={AUDIO_CODEC_OPTIONS}
              ariaLabel="音频"
              onChange={(nextValue) =>
                onPreferencesChange({
                  ...preferences,
                  audioCodec: nextValue as BatchPreferences['audioCodec'],
                })
              }
            />
          </div>
          <div className="settings-row">
            <strong>偏好不可用时</strong>
            <Select
              disabled={saving}
              value={String(preferences.allowFallback)}
              options={FALLBACK_OPTIONS}
              ariaLabel="偏好不可用时"
              onChange={(nextValue) =>
                onPreferencesChange({
                  ...preferences,
                  allowFallback: nextValue === 'true',
                })
              }
            />
          </div>
        </fieldset>

        <fieldset className="companion-settings" disabled={saving}>
          <div className="settings-row">
            <div>
              <strong>下载时附带字幕</strong>
              <p>视频/音频下载完成后顺带导出同名 SRT 字幕</p>
            </div>
            <input
              type="checkbox"
              checked={companions.subtitle.enabled}
              disabled={saving}
              aria-label="下载时附带字幕"
              onChange={(event) =>
                onCompanionsChange({
                  ...companions,
                  subtitle: {
                    ...companions.subtitle,
                    enabled: event.target.checked,
                  },
                })
              }
            />
          </div>
          <div className="settings-row">
            <strong>字幕语言</strong>
            <Select
              disabled={saving || !companions.subtitle.enabled}
              value={companions.subtitle.language}
              options={SUBTITLE_LANGUAGE_OPTIONS}
              ariaLabel="字幕语言"
              onChange={(nextValue) =>
                onCompanionsChange({
                  ...companions,
                  subtitle: {
                    enabled: companions.subtitle.enabled,
                    language: nextValue as SubtitleLanguagePref,
                  },
                })
              }
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>下载时附带弹幕</strong>
              <p>同时生成 XML 与可直接挂载播放的 ASS 弹幕，切片自动按时间裁剪</p>
            </div>
            <input
              type="checkbox"
              checked={companions.danmaku.enabled}
              disabled={saving}
              aria-label="下载时附带弹幕"
              onChange={(event) =>
                onCompanionsChange({
                  ...companions,
                  danmaku: {
                    ...companions.danmaku,
                    enabled: event.target.checked,
                  },
                })
              }
            />
          </div>
        </fieldset>

        <div className="settings-row">
          <div>
            <strong>默认下载目录</strong>
            <p
              className="settings-path"
              title={defaultDownloadDirectory ?? undefined}
            >
              {defaultDownloadDirectory ?? '尚未设置'}
            </p>
          </div>
          <div className="settings-actions">
            {defaultDownloadDirectory && (
              <Tooltip content="清除默认目录">
                <button
                  className="icon-button"
                  type="button"
                  aria-label="清除默认目录"
                  disabled={saving}
                  onClick={onClearDirectory}
                >
                  <RotateCcw size={17} />
                </button>
              </Tooltip>
            )}
            <Button
              icon={<FolderOpen size={16} />}
              disabled={saving}
              onClick={onChooseDirectory}
            >
              {saving ? '保存中' : '选择目录'}
            </Button>
          </div>
        </div>

        <div className="settings-row">
          <div>
            <strong>临时文件目录</strong>
            <p
              className="settings-path"
              title={resolvedWorkspaceRoot ?? undefined}
            >
              {resolvedWorkspaceRoot ??
                (temporaryDirectory
                  ? '正在解析自定义目录'
                  : '正在解析默认临时目录')}
            </p>
          </div>
          <div className="settings-actions">
            {temporaryDirectory && (
              <Tooltip content="恢复默认临时目录">
                <button
                  className="icon-button"
                  type="button"
                  aria-label="恢复默认临时目录"
                  disabled={saving}
                  onClick={onUseDefaultTemporaryDirectory}
                >
                  <RotateCcw size={17} />
                </button>
              </Tooltip>
            )}
            <Button
              icon={<FolderOpen size={16} />}
              disabled={saving}
              onClick={onChooseTemporaryDirectory}
            >
              {saving ? '保存中' : '选择目录'}
            </Button>
          </div>
        </div>

        <div className="settings-row">
          <div>
            <strong>软件声明</strong>
            <p>免责声明与免费使用说明，可随时再次查看。</p>
          </div>
          <div className="settings-actions">
            <Button icon={<ScrollText size={16} />} onClick={onOpenDisclaimer}>
              查看
            </Button>
          </div>
        </div>
      </section>
      <AdvancedSettings />
      <VersionUpdate
        currentVersion={currentVersion}
        manifest={updateManifest}
        checking={updateChecking}
        manualStatus={updateManualStatus}
        onCheckNow={onCheckUpdate}
      />
      <DiagnosticsEntry />
    </div>
  );
}
