import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { call } from './ipc';

export type CaptionButton = 'minimize' | 'maximize' | 'close';
export const minimizeWindow = () => getCurrentWindow().minimize();
export const toggleMaximize = () => getCurrentWindow().toggleMaximize();
export const closeWindow = () => getCurrentWindow().close();
export const setModalOpen = (open: boolean) => call<void>('set_modal_open', { open });
/** 窗口背衬：跟随桌面时启用可调浓度的 Acrylic，其余范围清除。 */
export const setWindowBackdrop = (
  backdrop: 'none' | 'acrylic',
  tint: string,
  alpha: number
) => call<boolean>('set_window_backdrop', { backdrop, tint, alpha });
// Rust 非客户区子类是否已接管 custom 标题栏。事件可能早于监听发出，启动时先查一次。
export const isNativeTitlebarReady = () => call<boolean>('is_titlebar_native_ready');
export async function observeNativeReady(onReady: () => void): Promise<() => void> {
  return listen('titlebar:native-ready', () => onReady());
}
export async function observeCaption(
  onMaximized: (value: boolean) => void,
  onHover: (value: CaptionButton | null) => void,
): Promise<() => void> {
  const window = getCurrentWindow();
  const update = () => { void window.isMaximized().then(onMaximized); };
  update();
  const resize = await window.onResized(update);
  try {
    const hover = await listen<string>('titlebar:hover', event =>
      onHover((event.payload as CaptionButton) || null));
    return () => { resize(); hover(); };
  } catch (error) {
    resize();
    throw error;
  }
}
