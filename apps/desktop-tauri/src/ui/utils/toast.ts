/**
 * toast —— 全局轻量瞬时反馈的命令式 API 与极简外部 store。
 * 服务范围：无需用户决策的一次性操作结果（如"已配置""已复制"）与全局操作错误。
 * 全局错误统一走 toast 自动消失；需要用户处理（带重试/操作按钮）的阻塞提示
 * 仍留在页面内（error-state），不要塞进 toast。
 * 展示组件为 components/common/Toast 的 ToastHost（App 挂载一次），
 * store 与 React 解耦，services/回调里也可直接调用。
 */

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  /** 自动消失时长 ms；0 表示不自动关闭。 */
  duration: number;
}

export interface ToastOptions {
  duration?: number;
}

/** 默认时长：普通提示 3s，错误 4.5s（给阅读留时间）。 */
export const DEFAULT_TOAST_DURATION = 3000;
const ERROR_TOAST_DURATION = 4500;

let sequence = 0;
let items: ToastItem[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeToast(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToasts(): readonly ToastItem[] {
  return items;
}

function push(
  type: ToastType,
  message: string,
  options?: ToastOptions
): number {
  const id = ++sequence;
  const duration =
    options?.duration ??
    (type === 'error' ? ERROR_TOAST_DURATION : DEFAULT_TOAST_DURATION);
  items = [...items, { id, type, message, duration }];
  emit();
  return id;
}

export const toast = {
  success(message: string, options?: ToastOptions): number {
    return push('success', message, options);
  },
  error(message: string, options?: ToastOptions): number {
    return push('error', message, options);
  },
  info(message: string, options?: ToastOptions): number {
    return push('info', message, options);
  },
  warning(message: string, options?: ToastOptions): number {
    return push('warning', message, options);
  },
  dismiss(id: number): void {
    items = items.filter((item) => item.id !== id);
    emit();
  },
};
