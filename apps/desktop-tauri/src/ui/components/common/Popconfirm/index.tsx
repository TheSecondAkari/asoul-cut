/**
 * Popconfirm —— 目标元素旁的气泡式二次确认，替代 window.confirm。
 * 用于行内删除等轻量危险操作：不打断上下文、不依赖宿主 WebView 对话框
 * （WKWebView 下 confirm 行为不可靠）。非阻塞，确认/取消均走回调。
 * 基于 Popover click 触发，确认/取消后自动关闭。
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Popover, type PopoverPlacement } from '../Popover';
import './index.css';

export interface PopconfirmProps {
  /** 主问题（必填）。 */
  title: ReactNode;
  /** 补充说明，展示在标题下方。 */
  content?: ReactNode;
  okText?: string;
  cancelText?: string;
  /** 确认按钮语义：删除等危险操作用 danger（默认）。 */
  okType?: 'danger' | 'primary';
  placement?: PopoverPlacement;
  /** 触发器禁用（如活任务不允许删除）：浮层不打开。 */
  disabled?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
  children: ReactElement;
}

export function Popconfirm({
  title,
  content,
  okText = '确定',
  cancelText = '取消',
  okType = 'danger',
  placement = 'top',
  disabled = false,
  onConfirm,
  onCancel,
  children,
}: PopconfirmProps) {
  const [open, setOpen] = useState(false);

  function handleConfirm() {
    setOpen(false);
    onConfirm?.();
  }

  function handleCancel() {
    setOpen(false);
    onCancel?.();
  }

  return (
    <Popover
      trigger="click"
      placement={placement}
      offset={10}
      showArrow
      disabled={disabled}
      open={open}
      onOpenChange={setOpen}
      popupClassName="popconfirm-popup"
      content={
        <div className="popconfirm" role="alertdialog" aria-label={typeof title === 'string' ? title : undefined}>
          <div className="popconfirm-body">
            <AlertTriangle
              className="popconfirm-icon"
              size={18}
              aria-hidden="true"
            />
            <div className="popconfirm-text">
              <div className="popconfirm-title">{title}</div>
              {content && <div className="popconfirm-content">{content}</div>}
            </div>
          </div>
          <div className="popconfirm-actions">
            <button
              type="button"
              className="text-button popconfirm-cancel"
              onClick={handleCancel}
            >
              {cancelText}
            </button>
            <button
              type="button"
              className={
                okType === 'danger' ? 'danger-button' : 'primary-button'
              }
              onClick={handleConfirm}
              autoFocus
            >
              {okText}
            </button>
          </div>
        </div>
      }
    >
      {children}
    </Popover>
  );
}
