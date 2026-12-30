/**
 * Popover —— 轻量浮层原语，Tooltip / Popconfirm 的共同底座。
 * 职责：触发器包裹与开合（click / hover）、四向定位与视口自动翻转、
 * 边缘滚动与窗口缩放跟随、外部点击 / Esc 关闭。浮层 portal 到 body，
 * 不受父级 overflow 与层叠上下文影响。
 * 仅提供定位与开合机制，不规定内容与外观（popupClassName 供上层定制）。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import './index.css';

export type PopoverPlacement = 'top' | 'bottom' | 'left' | 'right';

const VIEWPORT_MARGIN = 8;
const ARROW_SIZE = 10;
const OPPOSITE: Record<PopoverPlacement, PopoverPlacement> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

interface Coords {
  top: number;
  left: number;
  resolved: PopoverPlacement;
  /**
   * 箭头中心相对浮层边缘的坐标（top/bottom 为横坐标、left/right 为纵坐标）。
   * CSS 用 calc(--arrow-pos - 半个箭头宽) 换算成方块左/上缘。
   */
  arrowPos: number;
}

export interface PopoverProps {
  /** 浮层内容。 */
  content: ReactNode;
  /** 触发器，必须是单个元素（button/span 均可），Popover 会包一层 inline-flex span。 */
  children: ReactElement;
  /** 触发方式：点击切换 或 悬停/聚焦。 */
  trigger?: 'click' | 'hover';
  placement?: PopoverPlacement;
  /** 触发器与浮层的间距 px。 */
  offset?: number;
  showArrow?: boolean;
  /** 禁用触发（如包在 disabled 删除按钮外），此时直接渲染触发器。 */
  disabled?: boolean;
  popupClassName?: string;
  /** 受控开合；不传时由 Popover 自管理。 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  mouseEnterDelay?: number;
  mouseLeaveDelay?: number;
  /**
   * 浮层挂载容器，默认 document.body。
   * 嵌套浮层（如悬停面板里的下拉菜单）挂到外层浮层内部，指针在两者间移动
   * 不会触发外层 mouseleave，hover 面板得以保持展开。
   */
  getPopupContainer?: () => HTMLElement | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function Popover({
  content,
  children,
  trigger = 'click',
  placement = 'bottom',
  offset = 8,
  showArrow = false,
  disabled = false,
  popupClassName,
  open: openProp,
  onOpenChange,
  mouseEnterDelay = 100,
  mouseLeaveDelay = 120,
  getPopupContainer,
}: PopoverProps) {
  const isControlled = openProp !== undefined;
  const [innerOpen, setInnerOpen] = useState(false);
  const open = isControlled ? Boolean(openProp) : innerOpen;
  const [coords, setCoords] = useState<Coords | null>(null);

  const triggerRef = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number | null>(null);

  const changeOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setInnerOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const clearHoverTimer = useCallback(() => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }, []);

  /** 按触发器/浮层当前几何计算坐标，主方向放不下时翻转到对侧。 */
  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popupEl = popupRef.current;
    if (!triggerEl || !popupEl) return;
    const t = triggerEl.getBoundingClientRect();
    const p = popupEl.getBoundingClientRect();
    const fits: Record<PopoverPlacement, boolean> = {
      top: t.top - offset - p.height >= VIEWPORT_MARGIN,
      bottom: t.bottom + offset + p.height <= innerHeight - VIEWPORT_MARGIN,
      left: t.left - offset - p.width >= VIEWPORT_MARGIN,
      right: t.right + offset + p.width <= innerWidth - VIEWPORT_MARGIN,
    };
    let resolved = placement;
    if (!fits[resolved]) {
      const fallback = (
        [
          OPPOSITE[placement],
          'bottom',
          'top',
          'right',
          'left',
        ] as PopoverPlacement[]
      ).filter((candidate) => candidate !== placement);
      resolved =
        fallback.find((candidate) => fits[candidate]) ?? OPPOSITE[placement];
    }

    let top = 0;
    let left = 0;
    switch (resolved) {
      case 'top':
        top = t.top - p.height - offset;
        left = t.left + t.width / 2 - p.width / 2;
        break;
      case 'bottom':
        top = t.bottom + offset;
        left = t.left + t.width / 2 - p.width / 2;
        break;
      case 'left':
        top = t.top + t.height / 2 - p.height / 2;
        left = t.left - p.width - offset;
        break;
      case 'right':
        top = t.top + t.height / 2 - p.height / 2;
        left = t.right + offset;
        break;
    }
    left = clamp(left, VIEWPORT_MARGIN, innerWidth - p.width - VIEWPORT_MARGIN);
    top = clamp(top, VIEWPORT_MARGIN, innerHeight - p.height - VIEWPORT_MARGIN);
    const arrowPos =
      resolved === 'top' || resolved === 'bottom'
        ? clamp(
            t.left + t.width / 2 - left,
            ARROW_SIZE + 6,
            p.width - ARROW_SIZE - 6
          )
        : clamp(
            t.top + t.height / 2 - top,
            ARROW_SIZE + 6,
            p.height - ARROW_SIZE - 6
          );
    setCoords({ top, left, resolved, arrowPos });
  }, [offset, placement]);

  // 开合瞬间（DOM 提交后、浏览器绘制前）同步定位，避免浮层在 (0,0) 闪一帧。
  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, updatePosition]);

  // 浮层尺寸在首帧之后仍可能变化：消费方在 effect 中补 minWidth（Select 菜单
  // 宽度跟随触发器）、字体加载、内容异步渲染等。若不重测，定位用的是旧宽度，
  // 表现为“第一次打开错位、关闭再开才对齐”。ResizeObserver 回调在绘制前触发，
  // 这里重算不会产生可见闪烁。
  useLayoutEffect(() => {
    if (!open) return;
    const triggerEl = triggerRef.current;
    const popupEl = popupRef.current;
    if (!triggerEl || !popupEl) return;
    const observer = new ResizeObserver(() => updatePosition());
    observer.observe(triggerEl);
    observer.observe(popupEl);
    return () => observer.disconnect();
  }, [open, updatePosition]);

  // 打开期间跟随滚动与窗口缩放（capture 阶段才能收到容器内滚动）。
  // 浮层内部自身的滚动（下拉菜单、时钟三列等）不会移动触发器，跳过重定位，
  // 否则逐 scroll 事件的 getBoundingClientRect + setState 会和内部滚动抢帧，
  // 表现为长列表滚动卡顿/偶发失效。其余滚动合并到 rAF，每帧最多重算一次。
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const scheduleReposition = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updatePosition();
      });
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && popupRef.current?.contains(target)) return;
      scheduleReposition();
    };
    window.addEventListener('resize', scheduleReposition);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', scheduleReposition);
      window.removeEventListener('scroll', onScroll, true);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [open, updatePosition]);

  // click 触发：外部按下或 Esc 关闭。浮层与触发器内部的按下不处理，
  // 触发器上的 click 由 onClick 正常切换（mousedown 早于 click，排除后不冲突）。
  useEffect(() => {
    if (!open || trigger !== 'click') return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        popupRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      changeOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') changeOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, trigger, changeOpen]);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  // 禁用时仍保留触发器包裹层（不挂任何开合逻辑、不渲染浮层）：禁用/启用两态
  // DOM 结构一致，依赖 .popover-trigger 定位的消费方（主题卡片右上角删除钮的
  // absolute 定位）不会因 busy 切换丢掉包裹层而把按钮挤入正常文档流导致回流。
  if (disabled) {
    return <span className="popover-trigger">{children}</span>;
  }

  const clickProps =
    trigger === 'click'
      ? {
          onClick: () => changeOpen(!open),
        }
      : {};

  // hover 触发：触发器与浮层共享延迟计时，鼠标在两者间移动不会闪退；
  // 同时支持键盘聚焦触发（onFocus/onBlur 在 React 中会冒泡）。
  const hoverProps =
    trigger === 'hover'
      ? {
          onMouseEnter: () => {
            clearHoverTimer();
            hoverTimer.current = window.setTimeout(() => {
              hoverTimer.current = null;
              changeOpen(true);
            }, mouseEnterDelay);
          },
          onMouseLeave: () => {
            clearHoverTimer();
            hoverTimer.current = window.setTimeout(() => {
              hoverTimer.current = null;
              changeOpen(false);
            }, mouseLeaveDelay);
          },
          onFocus: () => {
            clearHoverTimer();
            changeOpen(true);
          },
          onBlur: () => {
            clearHoverTimer();
            hoverTimer.current = window.setTimeout(() => {
              hoverTimer.current = null;
              changeOpen(false);
            }, mouseLeaveDelay);
          },
        }
      : {};

  return (
    <>
      <span
        ref={triggerRef}
        className={`popover-trigger${open ? ' is-open' : ''}`}
        {...clickProps}
        {...hoverProps}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <div
            ref={popupRef}
            className={`popover-popup is-${coords?.resolved ?? placement}${
              popupClassName ? ` ${popupClassName}` : ''
            }`}
            style={
              coords
                ? ({
                    top: coords.top,
                    left: coords.left,
                    '--arrow-pos': `${coords.arrowPos}px`,
                  } as CSSProperties)
                : { visibility: 'hidden' }
            }
            onMouseEnter={
              trigger === 'hover' ? () => clearHoverTimer() : undefined
            }
            onMouseLeave={
              trigger === 'hover'
                ? () => {
                    clearHoverTimer();
                    hoverTimer.current = window.setTimeout(() => {
                      hoverTimer.current = null;
                      changeOpen(false);
                    }, mouseLeaveDelay);
                  }
                : undefined
            }
          >
            {showArrow && <span className="popover-arrow" aria-hidden="true" />}
            {content}
          </div>,
          getPopupContainer?.() ?? document.body
        )}
    </>
  );
}
