/**
 * 下载前的软件声明门禁：按已安装插件的 manifest 版本记录用户确认。
 * DASH、FLV、仅字幕与断点重连共用；条款与桌面端 services/settings/disclaimer.ts 同步。
 * 确认等待期间防止重复触发，组件卸载时放弃等待中的下载操作。
 */
import { Message, Modal } from '@arco-design/web-react';
import { useEffect, useRef, useState } from 'react';

const storageKey = 'downloadDisclaimerAcceptedVersion';
const disclaimerItems = [
  '本软件只提供视频解析，不提供任何资源上传、存储到服务器的功能。',
  '本软件仅解析来自 B 站 UP 主上传的普通单视频、合集和分集视频。',
  '本软件解析得到的内容均来自 UP 主上传、分享，其版权均归原作者所有。',
  '本软件仅可用作学习交流使用，未经原作者授权，禁止用于其他用途。',
  '本软件是免费纯净的，禁止以任何付费方式分发该软件。',
  '因使用本软件产生的版权问题，软件作者概不负责。',
];

function readAcceptedVersion(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get([storageKey], (stored) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(stored[storageKey]);
    });
  });
}

function saveAcceptedVersion(version: string): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [storageKey]: version }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

type Confirmation = {
  version: string;
  signal: AbortSignal;
  resolve: (accepted: boolean) => void;
};

export function useDownloadDisclaimer() {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<Confirmation | null>(null);
  const operation = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      operation.current?.abort();
      operation.current = null;
      pending.current?.resolve(false);
      pending.current = null;
    },
    []
  );

  async function runDownload(
    action: () => void | Promise<void>
  ): Promise<void> {
    if (operation.current) return;
    const current = new AbortController();
    operation.current = current;
    try {
      // 不使用手写 AppVersion，版本升级由浏览器提供的真实 manifest 判定。
      const version = chrome.runtime.getManifest().version;
      const acceptedVersion = await readAcceptedVersion();
      if (current.signal.aborted) return;
      if (acceptedVersion !== version) {
        const accepted = await new Promise<boolean>((resolve) => {
          const next = { version, signal: current.signal, resolve };
          pending.current = next;
          setError('');
          setConfirmation(next);
        });
        if (!accepted || current.signal.aborted) return;
      }
      await action();
    } catch (reason) {
      if (!current.signal.aborted) {
        Message.error(
          reason instanceof Error ? reason.message : '软件声明确认失败，请重试'
        );
      }
    } finally {
      if (operation.current === current) operation.current = null;
    }
  }

  function cancel() {
    if (saving) return;
    pending.current?.resolve(false);
    pending.current = null;
    setConfirmation(null);
  }

  async function confirm() {
    const current = pending.current;
    if (!current || saving) return;
    setSaving(true);
    setError('');
    try {
      await saveAcceptedVersion(current.version);
      if (current.signal.aborted) return;
      pending.current = null;
      setConfirmation(null);
      current.resolve(true);
    } catch (reason) {
      if (!current.signal.aborted) {
        setError(
          reason instanceof Error ? reason.message : '确认保存失败，请重试'
        );
      }
    } finally {
      if (!current.signal.aborted) setSaving(false);
    }
  }

  const disclaimerDialog = (
    <Modal
      visible={Boolean(confirmation)}
      title="软件声明"
      style={{
        width: 520,
        maxWidth: '90vw',
        maxHeight: '86vh',
        overflowY: 'auto',
      }}
      wrapStyle={{ zIndex: 2001 }}
      maskStyle={{ zIndex: 2000 }}
      closable={false}
      maskClosable={false}
      escToExit={false}
      unmountOnExit
      okText="已确认，继续下载"
      cancelText="暂不下载"
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      onOk={() => void confirm()}
      onCancel={cancel}
    >
      <p style={{ marginBottom: 8 }}>
        当前插件版本 v{confirmation?.version}，请阅读并手动确认以下声明：
      </p>
      <ol style={{ lineHeight: 1.8 }}>
        {disclaimerItems.map((item, index) => (
          <li key={index} style={{ marginBottom: 8 }}>
            {index + 1}. {item}
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" style={{ color: 'rgb(var(--danger-6))' }}>
          {error}
        </p>
      )}
    </Modal>
  );

  return { runDownload, disclaimerDialog };
}
