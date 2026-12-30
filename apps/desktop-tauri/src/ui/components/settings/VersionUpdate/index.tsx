/**
 * VersionUpdate —— 设置页"版本更新"区块：当前版本、最新版本清单
 * （更新内容、发布日期、下载地址、SHA256）与"检查更新"手动入口。
 * 服务范围：SettingsView 内的版本信息展示；检查状态由 useUpdateCheck
 * 提供，打开浏览器下载走 services/updateCheck。
 */
import { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Button } from '../../common/Button';
import {
  openPlatformDownload,
  openReleaseNotes,
  resolvePlatformDownload,
  resolvePlatformSha256,
  type UpdateManifest,
} from '../../../../services/updates/updateCheck';
import type { ManualCheckStatus } from '../../../hooks/useUpdateCheck';
import './index.css';

/** 更新内容列表：区块与弹窗共用。 */
export function ReleaseNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="release-notes">
      <p>更新内容</p>
      <ul>
        {notes.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

export function VersionUpdate({
  currentVersion,
  manifest,
  checking,
  manualStatus,
  onCheckNow,
}: {
  currentVersion: string;
  manifest: UpdateManifest | null;
  checking: boolean;
  manualStatus: ManualCheckStatus | null;
  onCheckNow: () => void;
}) {
  const [openError, setOpenError] = useState<string | null>(null);
  const downloadUrl = manifest ? resolvePlatformDownload(manifest) : null;
  const sha256 = manifest ? resolvePlatformSha256(manifest) : null;

  async function handleDownload(): Promise<void> {
    if (!downloadUrl) return;
    setOpenError(null);
    try {
      await openPlatformDownload(downloadUrl);
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : '无法打开下载地址');
    }
  }

  return (
    <section className="surface version-update">
      <div className="version-update-head">
        <div>
          <h3>版本更新</h3>
          <p>应用不会自动升级，发现新版本后请手动下载整包替换。</p>
        </div>
        {manifest ? (
          <span className="version-pill">新版本 v{manifest.version}</span>
        ) : (
          <span className="version-pill is-latest">v{currentVersion}</span>
        )}
      </div>

      <div className="version-meta">
        <div className="version-meta-row">
          <span className="version-meta-label">当前版本</span>
          <code>v{currentVersion}</code>
        </div>
        {manifest && (
          <div className="version-meta-row">
            <span className="version-meta-label">最新版本</span>
            <code>
              v{manifest.version}
              {manifest.publishedAt ? ` · 发布于 ${manifest.publishedAt}` : ''}
            </code>
          </div>
        )}
      </div>

      {manifest && <ReleaseNotes notes={manifest.releaseNotes} />}

      <div className="version-actions">
        <Button
          variant="primary"
          disabled={!downloadUrl}
          icon={<Download size={15} />}
          onClick={() => void handleDownload()}
        >
          去下载
        </Button>
        {manifest?.releaseNotesUrl && (
          <Button
            variant="text"
            onClick={() =>
              void openReleaseNotes(manifest.releaseNotesUrl as string).catch(
                () => undefined
              )
            }
          >
            查看更新详情
          </Button>
        )}
        <Button
          loading={checking}
          icon={<RefreshCw size={15} />}
          onClick={onCheckNow}
        >
          检查更新
        </Button>
      </div>

      {manualStatus && (
        <p className="version-check-status" data-kind={manualStatus.kind}>
          {manualStatus.text}
        </p>
      )}
      {openError && (
        <p className="version-check-status" data-kind="error">
          {openError}
        </p>
      )}
      {sha256 && <p className="version-sha">安装包 SHA256：{sha256}</p>}
    </section>
  );
}
