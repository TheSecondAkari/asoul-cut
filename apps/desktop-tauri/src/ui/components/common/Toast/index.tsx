/**
 * ToastHost —— toast 命令式 API 的唯一挂载点（App 挂一次）。
 * 订阅 utils/toast 的外部 store 渲染顶部居中栈；单条自动消失、可手动关闭、
 * 堆叠上限 4 条（超出移除最早一条）。颜色全部走主题变量与 --danger 语义色。
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import {
  getToasts,
  subscribeToast,
  toast,
  type ToastItem,
  type ToastType,
} from '../../../utils/toast';
import './index.css';

const MAX_VISIBLE = 4;

const TYPE_ICON: Record<ToastType, typeof Info> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
};

/** 单条 toast：挂载即计时，duration=0 时不自动关闭。 */
function ToastRow({ item }: { item: ToastItem }) {
  useEffect(() => {
    if (item.duration <= 0) return;
    const timer = window.setTimeout(() => toast.dismiss(item.id), item.duration);
    return () => window.clearTimeout(timer);
  }, [item.id, item.duration]);

  const Icon = TYPE_ICON[item.type];
  return (
    <div className={`toast-item toast-${item.type}`} role="status">
      <Icon size={16} className="toast-icon" aria-hidden="true" />
      <span className="toast-message">{item.message}</span>
      <button
        type="button"
        className="toast-close"
        aria-label="关闭提示"
        onClick={() => toast.dismiss(item.id)}
      >
        <X size={13} />
      </button>
    </div>
  );
}

export function ToastHost() {
  // React 17 无 useSyncExternalStore，用订阅 + 拷贝触发渲染。
  const [items, setItems] = useState<ToastItem[]>(() => [...getToasts()]);
  useEffect(
    () =>
      subscribeToast(() => {
        setItems([...getToasts()].slice(-MAX_VISIBLE));
      }),
    []
  );

  if (items.length === 0) return null;
  return createPortal(
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </div>,
    document.body
  );
}
