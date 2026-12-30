/**
 * Spin —— 统一的加载指示，两种用法：
 * 1. 纯指示（无 children）：按钮内"处理中"、状态行转圈，颜色跟随 currentColor；
 * 2. 包裹内容（有 children）：<Spin spinning tip="正在读取…">内容</Spin>，
 *    spinning 时在内容上浮一层浅蒙层 + 居中转圈与提示文案，并阻断下层交互。
 * 旋转动画复用 base.css 的 @keyframes spin（全工程唯一来源）。
 */
import type { CSSProperties, ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import './index.css';

export interface SpinProps {
  size?: number;
  /** 无障碍标签；纯装饰场景留空（aria-hidden）。包裹模式默认用 tip。 */
  label?: string;
  className?: string;

  /* ---- 包裹模式（传 children 时生效） ---- */
  children?: ReactNode;
  /** 是否处于加载态：true 时显示蒙层。 */
  spinning?: boolean;
  /** 蒙层中央的提示文案，如"正在读取轨道与关键帧…"。 */
  tip?: ReactNode;
  /**
   * 蒙层定位：'absolute'（默认）覆盖包裹内容（Spin 容器为 relative）；
   * 'fixed' 覆盖整个视口，用于全屏级等待。
   */
  scope?: 'absolute' | 'fixed';
  /** 蒙层私有修饰类（调用方只做配色等微调，不写结构样式）。 */
  overlayClassName?: string;
  /** 蒙层内联样式（一般不需要）。 */
  overlayStyle?: CSSProperties;
}

export function Spin({
  size = 16,
  label,
  className = '',
  children,
  spinning = false,
  tip,
  scope = 'absolute',
  overlayClassName = '',
  overlayStyle,
}: SpinProps) {
  // 纯指示模式：只输出一个旋转图标。
  if (children === undefined || children === null) {
    return (
      <LoaderCircle
        className={`spin ${className}`.trim()}
        size={size}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      />
    );
  }

  const statusLabel = typeof tip === 'string' ? tip : label;
  return (
    <div
      className={`spin-container${spinning ? ' is-spinning' : ''}${
        className ? ` ${className}` : ''
      }`}
      aria-busy={spinning || undefined}
    >
      {children}
      {spinning && (
        <div
          className={`spin-overlay spin-overlay--${scope}${
            overlayClassName ? ` ${overlayClassName}` : ''
          }`}
          role="status"
          aria-live="polite"
          style={overlayStyle}
        >
          <LoaderCircle
            className="spin"
            size={size}
            aria-label={statusLabel}
            aria-hidden={statusLabel ? undefined : true}
          />
          {tip && <span className="spin-tip">{tip}</span>}
        </div>
      )}
    </div>
  );
}
