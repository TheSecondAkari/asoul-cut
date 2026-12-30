/**
 * Modal —— 桌面端唯一的模态弹窗骨架。
 * 职责：
 * - 统一 backdrop 结构（复用 shared.css 的 .modal-backdrop，含暗色/模糊）；
 * - 统一 role="dialog" + aria-modal="true" 契约（TitleBar MutationObserver
 *   靠该属性探测模态、锁定标题栏按钮，所有弹窗必须经过本组件）；
 * - 统一关闭途径：Esc（window keydown）、backdrop 点击（mousedown，避免
 *   从内嵌 iframe 拖出松手时误关）、右上角关闭叉；
 * - 提供可选的标准头部（title/subtitle + 关闭叉）。
 * 边界：弹窗的宽/圆角/内边距/阴影等外观由各弹窗自身 className 负责，
 * 本组件不带默认外观，保证既有弹窗视觉零变化；不做焦点陷阱与 body 滚动
 * 锁定（桌面 shell 为固定布局，历史无此行为，避免引入行为变化）。
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './index.css';

let titleIdCounter = 0;

export interface ModalProps {
  children: ReactNode;
  /** 缺省时为强制弹窗：不响应 Esc/backdrop、不渲染关闭叉（如软件声明、迁移选择）。 */
  onClose?: () => void;
  /** 提供后渲染标准头部 h2；自定义复杂头部时留空，内容放 children。 */
  title?: ReactNode;
  /** 标准头部标题下方的副标题（登录弹窗的状态文案等）。 */
  subtitle?: ReactNode;
  /** 无 title 且无自定义 aria 关联时必填（如"添加视频"内容型弹窗）。 */
  ariaLabel?: string;
  /** 自定义头部时显式关联内容区 h2/h3 的 id。 */
  ariaLabelledBy?: string;
  /** 对话框自定义类（add-dialog/login-dialog 等，负责外观）。 */
  className?: string;
  /** backdrop 自定义类（如 disclaimer-backdrop 抬升 z-index）。 */
  backdropClassName?: string;
  /** Esc 是否关闭，默认 true；无 onClose 或 closeDisabled 时自动失效。 */
  closeOnEsc?: boolean;
  /** 点击遮罩是否关闭，默认 false（沿用历史行为，仅预览弹窗开启）。 */
  closeOnBackdrop?: boolean;
  /** 是否显示右上角关闭叉，默认 = 存在 onClose。 */
  showClose?: boolean;
  /** 忙态：关闭叉禁用且 Esc 忽略（如添加视频窗口加载中）。 */
  closeDisabled?: boolean;
  /** 关闭叉与读屏的文案，默认"关闭"。 */
  closeLabel?: string;
}

export function Modal({
  children,
  onClose,
  title,
  subtitle,
  ariaLabel,
  ariaLabelledBy,
  className,
  backdropClassName,
  closeOnEsc = true,
  closeOnBackdrop = false,
  showClose,
  closeDisabled = false,
  closeLabel = '关闭',
}: ModalProps) {
  const autoTitleId = useMemo(() => `modal-title-${++titleIdCounter}`, []);
  const dismissible = Boolean(onClose);
  const rendersClose = showClose ?? dismissible;
  const labelledBy = title ? ariaLabelledBy ?? autoTitleId : ariaLabelledBy;

  useEffect(() => {
    if (!dismissible || !closeOnEsc || closeDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismissible, closeOnEsc, closeDisabled, onClose]);

  return (
    <div
      className={`modal-backdrop${
        backdropClassName ? ` ${backdropClassName}` : ''
      }`}
      role="presentation"
      onMouseDown={(event) => {
        if (
          closeOnBackdrop &&
          dismissible &&
          !closeDisabled &&
          event.target === event.currentTarget
        ) {
          onClose?.();
        }
      }}
    >
      <section
        className={className}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : ariaLabel}
      >
        {title ? (
          <header className="modal-header">
            <div className="modal-heading">
              <h2 id={labelledBy}>{title}</h2>
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
            {rendersClose ? (
              <button
                type="button"
                className="close-button"
                aria-label={closeLabel}
                disabled={closeDisabled}
                onClick={() => onClose?.()}
              >
                <X size={18} />
              </button>
            ) : null}
          </header>
        ) : null}
        {children}
      </section>
    </div>
  );
}
