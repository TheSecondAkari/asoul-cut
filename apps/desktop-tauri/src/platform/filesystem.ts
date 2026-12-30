import { call } from './tauri/ipc';

export const createDirectory = (path: string) => call<void>('create_directory', { path });
export const getTemporaryDirectory = () => call<string>('known_directory', { kind: 'temp' });
export const getCacheDirectory = () => call<string>('known_directory', { kind: 'cache' });
export const getDownloadsDirectory = () => call<string>('known_directory', { kind: 'downloads' });
export const getApplicationDataDirectory = () => call<string>('known_directory', { kind: 'appdata' });
export const joinPath = (...parts: string[]) => call<string>('join_path', { parts });
export const getParentDirectory = (path: string) => call<string>('parent_directory', { path });
export const writeTextFile = (path: string, content: string) => call<void>('write_text_file', { path, content });
export const readTextFile = (path: string) => call<string>('read_text_file', { path });
export const writeBinaryFile = (path: string, content: ArrayBuffer) =>
  call<void>('write_binary_file', { path, content: Array.from(new Uint8Array(content)) });
/** 系统“另存为”直接写入文本；返回保存路径，用户取消返回 null。 */
export const saveTextFile = (fileName: string, content: string) =>
  call<string | null>('save_text_file', { fileName, content });
export const readBinaryFile = async (path: string): Promise<ArrayBuffer> =>
  new Uint8Array(await call<number[]>('read_binary_file', { path })).buffer;
export const getFileSize = (path: string) => call<number>('file_size', { path });
export const pathExists = (path: string) => call<boolean>('path_exists', { path });
export const moveFile = (source: string, destination: string) => call<void>('move_file', { source, destination });
export const removePath = (path: string) => call<void>('remove_path', { path });
export const removePathWithRetry = (path: string, retryDelays?: readonly number[]) =>
  call<void>('remove_path', { path, retryDelays });
export const restrictToCurrentUser = (path: string) => call<void>('restrict_path', { path, directory: false });
export const restrictDirectoryToCurrentUser = (path: string) => call<void>('restrict_path', { path, directory: true });
