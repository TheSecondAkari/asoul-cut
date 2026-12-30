/**
 * VideoWorkspace —— “添加视频”弹窗内容：链接/BV 解析入口，解析成功后切换为批量选择面板。
 * 服务范围：App 添加视频弹窗；解析成功后挂载 BatchDownloadPanel。
 * 解析可中止（停止按钮/卸载），忙态经 onBusy 上抛以驱动 App 的全局添加锁。
 */
import { useEffect, useRef, useState } from 'react';
import {
  resolveVideoInfo,
  type VideoInfo,
} from '../../../../services/bilibili/bilibili';
import { getErrorMessage } from '../../../../services/settings/directoryBrowser';
import type { BatchPreferences } from '../../../../services/tasks/batchDownload';
import type { DownloadDraft } from '../../../../services/tasks/downloadDrafts';
import type { ExportCompanionSettings } from '../../../../services/settings/settings';
import { BatchDownloadPanel } from '../../batch/BatchDownloadPanel';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import './index.css';

export function VideoWorkspace({
  defaultDownloadDirectory,
  preferences,
  companions,
  onAdd,
  onAdded,
  onBusy,
}: {
  defaultDownloadDirectory: string | null;
  preferences: BatchPreferences;
  companions: ExportCompanionSettings;
  onAdd: (drafts: DownloadDraft[]) => Promise<string[]>;
  onAdded: (ids: string[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [source, setSource] = useState('');
  const [video, setVideo] = useState<VideoInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function resolve() {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      const info = await resolveVideoInfo({ source, signal: current.signal });
      if (!current.signal.aborted) setVideo(info);
    } catch (reason) {
      if (!current.signal.aborted) setError(getErrorMessage(reason));
    } finally {
      controller.current = null;
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <div className="view-stack">
      {!video ? (
        <div className="source-picker">
          <div className="section-heading">
            <div>
              <h3>添加视频</h3>
            </div>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void resolve();
            }}
          >
            <label className="field">
              <div className="source-control">
                <Input
                  autoFocus
                  value={source}
                  disabled={busy}
                  placeholder="B站视频链接 或 BV 号"
                  onChange={(event) => setSource(event.target.value)}
                />
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy}
                  disabled={!source.trim()}
                >
                  {busy ? '正在读取基础信息' : '解析'}
                </Button>
              </div>
            </label>
            {busy && (
              <Button
                variant="text"
                onClick={() => controller.current?.abort()}
              >
                停止解析
              </Button>
            )}
          </form>
        </div>
      ) : (
        <BatchDownloadPanel
          video={video}
          defaultDirectory={defaultDownloadDirectory}
          preferences={preferences}
          companions={companions}
          onAdd={onAdd}
          onAdded={onAdded}
          onBusy={onBusy}
          onBack={() => setVideo(null)}
        />
      )}
      {error && (
        <p className="error-state" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
