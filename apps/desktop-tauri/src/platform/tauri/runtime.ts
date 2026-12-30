import { call } from './ipc';

export type RuntimeInfo = {
  os: 'Windows' | 'Darwin';
  arch: string;
  version: string;
  appRoot: string;
  frame: 'custom' | 'compat' | 'native';
};
export const runtime: RuntimeInfo = {
  os: 'Darwin', arch: '', version: '', appRoot: '', frame: 'native',
};

export async function initializeNativeRuntime(): Promise<void> {
  Object.assign(runtime, await call<RuntimeInfo>('get_runtime_info'));
}
export const windowReady = () => call<void>('window_ready');
