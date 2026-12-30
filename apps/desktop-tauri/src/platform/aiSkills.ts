// 内嵌 CLI skill 的版本信息与导出契约；不管理外部工具目录。
import { call } from './tauri/ipc';

export type SkillsStatus = {
  version: string;
  cliPath: string;
};

export const getAiSkillsStatus = () => call<SkillsStatus>('ai_skills_status');

/** GUI 与 CLI 使用同一份原生 ZIP 生成逻辑；这里只适配 IPC 字节。 */
export async function exportAiSkillsPackage(): Promise<Uint8Array> {
  return new Uint8Array(await call<number[]>('ai_skills_export_package'));
}
