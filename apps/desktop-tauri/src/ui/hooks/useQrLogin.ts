/**
 * B 站扫码登录状态机 hook。
 * 服务范围：App 顶层的 LoginDialog（components/layout/LoginDialog）。
 * 持有二维码弹窗开关、轮询进度文案、二维码图片与错误；重复打开先中止上一轮。
 * 登录成功通过 onLoggedIn 回调通知 App（刷新用户态与添加窗口身份版本）。
 */
import { useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  loginWithQrCode,
  type LoginUser,
} from '../../services/auth/auth';
import { getErrorMessage } from '../../services/settings/directoryBrowser';

export function useQrLogin(onLoggedIn: (user: LoginUser) => void) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('正在生成二维码');
  const [error, setError] = useState<string | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  /** 打开弹窗并开始扫码轮询；已有进行中的轮询时先中止。 */
  async function start(): Promise<void> {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setOpen(true);
    setBusy(true);
    setError(null);
    setQrImage(null);
    setMessage('正在生成二维码');
    let generatedUrl = '';

    try {
      const nextUser = await loginWithQrCode({
        signal: controller.signal,
        onProgress: (progress) => {
          setMessage(progress.message);
          if ('qrUrl' in progress && progress.qrUrl !== generatedUrl) {
            generatedUrl = progress.qrUrl;
            void QRCode.toDataURL(progress.qrUrl, {
              width: 220,
              margin: 1,
              errorCorrectionLevel: 'M',
            }).then(setQrImage);
          }
        },
      });
      onLoggedIn(nextUser);
      setOpen(false);
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(getErrorMessage(caught));
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      setBusy(false);
    }
  }

  /** 关闭弹窗并中止当前轮询（不清除登录态）。 */
  function close(): void {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setOpen(false);
  }

  return { open, busy, message, error, qrImage, start, close };
}
