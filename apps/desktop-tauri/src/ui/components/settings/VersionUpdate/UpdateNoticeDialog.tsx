/**
 * UpdateNoticeDialog —— 启动自动检查（或手动检查）发现新版本时的
 * 模态通知：展示新版本号、mandatory 标记、更新内容；「去下载」用
 * 系统浏览器打开当前平台整包，「以后再说」关闭并把该版本记为已知晓。
 * mandatory 版本不提供关闭入口。
 */
import { useState } from 'react';
import { Download, X } from 'lucide-react';
import {
  openPlatformDownload,
  resolvePlatformDownload,
  type UpdateManifest,
} from '../../../../services/updates/updateCheck';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import { ReleaseNotes } from './index';
import './index.css';

export function UpdateNoticeDialog({
  manifest,
  onClose,
}: {
  manifest: UpdateManifest;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const downloadUrl = resolvePlatformDownload(manifest);

  async function handleDownload(): Promise<void> {
    if (!downloadUrl) {
      setError('当前平台暂无可用下载地址，请前往发布页查看');
      return;
    }
    setError(null);
    try {
      await openPlatformDownload(downloadUrl);
    } catch (openError) {
      setError(
        openError instanceof Error ? openError.message : '无法打开下载地址'
      );
    }
  }

  return (
    <Modal
      className="update-notice"
      ariaLabel={`发现新版本 v${manifest.version}`}
      // mandatory 版本不提供任何关闭入口：不传 onClose，Modal 即退化为强制弹窗。
      onClose={manifest.mandatory ? undefined : onClose}
      showClose={false}
      closeLabel="关闭更新通知"
    >
      <div className="update-notice-head">
        <div>
          <h2>
            发现新版本 v{manifest.version}
            {manifest.mandatory && (
              <span className="mandatory-tag">需更新</span>
            )}
          </h2>
          <p className="update-notice-sub">
            {manifest.publishedAt
              ? `发布于 ${manifest.publishedAt} · `
              : ''}
            应用不会自动升级，请下载整包手动替换
          </p>
        </div>
        {!manifest.mandatory && (
          <button
            className="close-button"
            type="button"
            aria-label="关闭更新通知"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        )}
      </div>

      <ReleaseNotes notes={manifest.releaseNotes} />

      {error && (
        <p className="version-check-status" data-kind="error">
          {error}
        </p>
      )}

      <div className="update-notice-footer">
        {!manifest.mandatory && (
          <Button onClick={onClose}>以后再说</Button>
        )}
        <Button
          variant="primary"
          disabled={!downloadUrl}
          icon={<Download size={15} />}
          onClick={() => void handleDownload()}
        >
          去下载
        </Button>
      </div>
    </Modal>
  );
}
