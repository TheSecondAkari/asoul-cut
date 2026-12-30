/** UI 对内核错误的展示分类；门控与退避只由 Rust 执行。 */
import { NativeError } from '../../platform/tauri/ipc';
export function isMetadataBlockedError(error: unknown): boolean {
  return error instanceof NativeError && ['RATE_LIMITED', 'NOT_LOGGED_IN'].includes(error.code);
}
export function isInsufficientSpaceError(error: unknown): boolean {
  return error instanceof NativeError && error.code === 'INSUFFICIENT_SPACE';
}
