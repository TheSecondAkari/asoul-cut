/**
 * Button —— 标准按钮。
 * variant 映射到既有的 primary/secondary/danger/text-button 类（样式事实源
 * 仍在全局 shared.css，裸类名按钮继续可用，支持渐进迁移）。
 * - size="sm"：紧凑高度（气泡确认等小空间）；md 与输入控件同高 36px。
 * - loading：前置转圈、按钮禁用、aria-busy，宽度不因文字消失而跳动。
 * - icon：可选前置图标（lucide 节点）。
 * 纯图标按钮（.icon-button）不走本组件。
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spin } from '../Spin';
import './index.css';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'text';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 加载态：显示转圈并禁用点击。 */
  loading?: boolean;
  /** 前置图标（通常 14-15px 的 lucide 节点）。loading 时由转圈替代。 */
  icon?: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'primary-button',
  secondary: 'secondary-button',
  danger: 'danger-button',
  text: 'text-button',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = [
    VARIANT_CLASS[variant],
    size === 'sm' ? 'button--sm' : '',
    loading ? 'is-loading' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spin size={13} /> : icon}
      {children != null && children !== false ? <span>{children}</span> : null}
    </button>
  );
}
