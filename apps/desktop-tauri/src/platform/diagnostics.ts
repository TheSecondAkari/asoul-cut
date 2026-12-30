// 诊断日志平台契约：批量追加与导出均由原生层直接落盘，跨重启保留。
import { call } from './tauri/ipc';

export type DiagnosticsEntry = {
  level: 'INFO' | 'WARN' | 'ERROR';
  event: string;
  taskId?: string;
  stage?: string;
  code?: string;
  message?: string;
};

export const appendDiagnostics = (entries: DiagnosticsEntry[]) =>
  call<void>('append_diagnostics', { entries });

/** 打开系统“另存为”，用户取消返回 null。 */
export const exportDiagnostics = () =>
  call<string | null>('export_diagnostics');
