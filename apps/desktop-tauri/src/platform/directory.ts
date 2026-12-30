import { call } from './tauri/ipc';
export type NativeDirectoryEntry = { name: string; type: 'DIRECTORY' | 'FILE' };
export const selectDirectory = () => call<string | null>('select_directory');
export async function readDirectory(path: string): Promise<NativeDirectoryEntry[]> {
  const entries = await call<NativeDirectoryEntry[]>('read_directory', { path });
  return entries.sort((a, b) => a.type === b.type
    ? a.name.localeCompare(b.name, 'zh-CN') : a.type === 'DIRECTORY' ? -1 : 1);
}
