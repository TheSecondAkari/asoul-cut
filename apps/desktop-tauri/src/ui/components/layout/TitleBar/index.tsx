import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { runtime } from '../../../../platform/runtime';
import {
  minimizeWindow,
  toggleMaximize,
  closeWindow,
  observeCaption,
  observeNativeReady,
  isNativeTitlebarReady,
  setModalOpen,
  type CaptionButton,
} from '../../../../platform/window';
import './index.css';

const NATIVE_PENDING_CLASS = 'native-titlebar-pending';

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const [hovered, setHovered] = useState<CaptionButton | null>(null);
  const [modal, setModal] = useState(false);
  // custom 帧下，Rust 非客户区子类异步挂载，就绪前一律使用 compat 交互兜底
  // （真按钮 + Tauri JS 窗口 API + drag-region），保证窗口始终可操作。
  const [nativeReady, setNativeReady] = useState(false);
  useEffect(() => {
    if (runtime.frame === 'native') return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void observeCaption(setMaximized, setHovered).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    // Includes nested task, theme and confirmation dialogs without duplicating
    // their state in App. All existing dialogs carry aria-modal or a backdrop.
    const update = () => {
      const open = Boolean(
        document.querySelector('[aria-modal="true"], .modal-backdrop')
      );
      setModal(open);
      void setModalOpen(open);
    };
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal'],
    });
    update();
    return () => {
      disposed = true;
      stop?.();
      observer.disconnect();
      void setModalOpen(false);
    };
  }, []);
  useEffect(() => {
    if (runtime.frame !== 'custom') {
      setNativeReady(true);
      return;
    }
    let disposed = false;
    let stop: (() => void) | undefined;
    const markReady = () => {
      if (disposed) return;
      setNativeReady(true);
      // 交由 WM_NCHITTEST 在鼠标下一次移动时重新推送高亮，避免状态残留。
      setHovered(null);
    };
    void observeNativeReady(markReady).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    // 事件可能在监听注册前已发出，启动时主动查一次。
    void isNativeTitlebarReady().then((ready) => {
      if (ready) markReady();
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (runtime.frame !== 'custom') return;
    // pending 期间关闭 app-region，让 DOM 事件与 drag-region 兜底正常工作。
    document.body.classList.toggle(NATIVE_PENDING_CLASS, !nativeReady);
    return () => document.body.classList.remove(NATIVE_PENDING_CLASS);
  }, [nativeReady]);
  if (runtime.frame === 'native') return null;
  const compat = runtime.frame === 'compat';
  // 原生子类就绪前，custom 帧复用 compat 交互；就绪后按钮变纯展示，
  // 点击由 Rust 投递 SC_MINIMIZE/SC_MAXIMIZE/WM_CLOSE（保留 Snap Layouts）。
  const interactive = compat || !nativeReady;
  const drag = interactive && !modal ? { 'data-tauri-drag-region': true } : {};
  const controls = [
    {
      name: 'minimize' as const,
      label: '最小化',
      icon: <Minus size={16} />,
      action: minimizeWindow,
    },
    {
      name: 'maximize' as const,
      label: '最大化或还原',
      icon: maximized ? <Copy size={12} /> : <Square size={13} />,
      action: toggleMaximize,
    },
    {
      name: 'close' as const,
      label: '关闭',
      icon: <X size={17} />,
      action: closeWindow,
    },
  ];
  return (
    <header className="titlebar" {...drag}>
      <div className="titlebar-brand" {...drag}>
        <img src="/icons/app-icon.png" alt="" draggable={false} {...drag} />
        <span {...drag}>A-SOUL Cut</span>
      </div>
      <div className="window-controls">
        {controls.map((control) => {
          const className = `window-control ${control.name}${
            hovered === control.name ? ' is-hovered' : ''
          }`;
          return interactive ? (
            <button
              key={control.name}
              className={className}
              aria-label={control.label}
              onClick={() => void control.action()}
            >
              {control.icon}
            </button>
          ) : (
            <div
              key={control.name}
              className={className}
              role="button"
              aria-label={control.label}
            >
              {control.icon}
            </div>
          );
        })}
      </div>
    </header>
  );
}
