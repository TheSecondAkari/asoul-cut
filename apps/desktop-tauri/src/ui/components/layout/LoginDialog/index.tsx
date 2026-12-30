/**
 * LoginDialog —— 哔哩哔哩扫码登录模态弹窗（二维码、轮询进度、失败重试）。
 * 服务范围：App 通过 useQrLogin 驱动；本组件只负责展示与关闭/重试回调。
 * forced 模式（启动/登出后的登录闸门）：不渲染关闭叉、不响应 Esc，
 * 展示强制登录理由；底部提供“刷新二维码”与“退出应用”——强制弹窗会锁定
 * 标题栏按钮，不提供退出入口用户将无法关闭应用。
 */
import { QrCode, RefreshCw, ShieldCheck, Power, Info } from 'lucide-react';
import { Button } from '../../common/Button';
import { Tooltip } from '../../common/Tooltip';
import { Modal } from '../../common/Modal';
import './index.css';

export function LoginDialog({
  message,
  error,
  qrImage,
  canRetry,
  forced = false,
  onClose,
  onRetry,
  onExit,
}: {
  message: string;
  error: string | null;
  qrImage: string | null;
  /** 轮询已结束且存在错误时展示“重新获取”。 */
  canRetry: boolean;
  /** 强制登录闸门：无关闭入口，登录成功前无法跳过。 */
  forced?: boolean;
  onClose?: () => void;
  onRetry: () => void;
  /** 强制模式底部“退出应用”回调（直接关闭主窗口退出进程）。 */
  onExit?: () => void;
}) {
  return (
    <Modal
      className={forced ? 'login-dialog login-dialog--forced' : 'login-dialog'}
      title={forced ? '登录哔哩哔哩账号后开始使用' : '哔哩哔哩扫码登录'}
      subtitle={
        forced
          ? '需登录B站账号才能解析与下载视频，请使用哔哩哔哩手机客户端扫码'
          : message
      }
      closeLabel="关闭登录"
      // 强制模式不传 onClose：弹窗无关闭叉、不响应 Esc，登录成功由外部关闭。
      onClose={forced ? undefined : onClose}
    >
      {forced && (
        <div className="login-required-note">
          <p className="login-required-title">为什么必须登录？</p>
          <ul>
            <li>
              未登录（游客）只能获取到
              <strong>低清晰度（通常最高 480P）</strong>
              ；登录后才能解析 720P / 1080P 及以上画质与更高规格音轨。
            </li>
            <li>
              可下载的清晰度上限与账号权益一致，
              <strong>大会员清晰度、受限或充电视频</strong>
              只有登录对应账号后才能获取。
            </li>
            <li>
              未登录时字幕清单等信息可能缺失，会导致
              <strong>附带字幕无法选择</strong>
              ；这些均为 B 站对游客的限制，非本应用限制。
            </li>
          </ul>
          <p className="login-required-privacy">
            <ShieldCheck size={14} />
            登录凭据仅保存在本机系统凭据库，不会上传任何第三方服务器
          </p>
        </div>
      )}
      <div className="qr-frame">
        {qrImage ? (
          <img src={qrImage} alt="哔哩哔哩登录二维码" />
        ) : (
          <QrCode size={96} strokeWidth={1.25} />
        )}
      </div>
      {error && (
        <div className="error-state" role="alert">
          {error}
        </div>
      )}
      {canRetry && !forced && (
        <Button variant="primary" icon={<QrCode size={16} />} onClick={onRetry}>
          重新获取
        </Button>
      )}
      {forced && (
        <div className="login-dialog-footer">
          <Button
            variant="text"
            icon={<Power size={15} />}
            className="login-exit-button"
            onClick={onExit}
          >
            退出应用
          </Button>
          <span className="login-refresh-group">
            <Tooltip
              placement="top"
              content="二维码约 3 分钟有效，过期或扫码无响应时，点刷新重新获取。"
            >
              <Button
                variant="secondary"
                icon={<RefreshCw size={15} />}
                onClick={onRetry}
              >
                刷新二维码
              </Button>
            </Tooltip>
          </span>
        </div>
      )}
    </Modal>
  );
}
