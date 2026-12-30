/** 工作区规则在共享内核；前端只提交设置与任务身份。 */
import { call } from '../../platform/tauri/ipc';
import { joinPath } from '../../platform/filesystem';
export type DefaultWorkspaceInfo = { tasksRoot: string; portableAppRoot: string | null };
export function getStructuralPortableAppRoot(): Promise<string | null> {
  return call('structural_portable_root');
}
export function resolveDefaultWorkspaceInfo(): Promise<DefaultWorkspaceInfo> {
  return call('default_workspace_info');
}
export function resolveTaskWorkspaceRoot(customTemporaryDirectory: string | null): Promise<string> {
  return call('task_workspace_root', { custom: customTemporaryDirectory });
}
export function prepareTaskWorkingDirectory(workspaceRoot: string, taskId: string): Promise<string> {
  return call('prepare_task_directory', { workspaceRoot, taskId });
}
export function getTaskWorkingDirectory(workspaceRoot: string, taskId: string): Promise<string> {
  return joinPath(workspaceRoot, taskId);
}
