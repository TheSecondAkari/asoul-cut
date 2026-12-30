// 命令行入口 PATH 配置的平台契约（Windows 注册表 / macOS 符号链接）。
import { call } from './tauri/ipc';

export type ShellPathStatus = {
  /** PATH/符号链接中是否已配置本程序入口。 */
  configured: boolean;
  /** 当前程序随包的原生 CLI 是否存在。 */
  targetExists: boolean;
  configuredPath: string;
  launcherPath: string;
  /** macOS 回退 ~/.local/bin 时的额外提示。 */
  notice?: string | null;
};

export const getShellPathStatus = () =>
  call<ShellPathStatus>('shell_path_status');
export const configureShellPath = () =>
  call<ShellPathStatus>('shell_path_configure');
export const removeShellPath = () =>
  call<ShellPathStatus>('shell_path_remove');
