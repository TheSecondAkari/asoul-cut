import { call } from './tauri/ipc';
export const readStoredData = (key: string) => call<string | null>('read_stored_data', { key });
export const writeStoredData = (key: string, value: string) => call<void>('write_stored_data', { key, value });
