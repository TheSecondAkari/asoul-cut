/**
 * Tooltip —— 悬停/聚焦轻提示，替代原生 title（延迟、主题、边缘翻转、箭头）。
 * 基于 Popover 的 hover 触发；仅作展示，不承载可交互内容。
 * 用法：<Tooltip content="删除记录"><button className="icon-button">…</button></Tooltip>
 * 注意：disabled 按钮不触发鼠标事件，disabled 触发器的提示请包在外层 span 上。
 */
import type { ReactElement, ReactNode } from 'react';
import { Popover, type PopoverPlacement } from '../Popover';
import './index.css';

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement;
  placement?: PopoverPlacement;
  /** 无内容或显式禁用时不渲染浮层（用于条件提示）。 */
  disabled?: boolean;
}

export function Tooltip({
  content,
  children,
  placement = 'top',
  disabled = false,
}: TooltipProps) {
  if (disabled || content === null || content === undefined || content === '') {
    return <>{children}</>;
  }
  return (
    <Popover
      trigger="hover"
      placement={placement}
      offset={6}
      showArrow
      popupClassName="tooltip-popup"
      content={<span role="tooltip">{content}</span>}
    >
      {children}
    </Popover>
  );
}
