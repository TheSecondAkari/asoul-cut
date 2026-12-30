/** 配方恢复由内核重新解析与匹配轨道；不在 GUI/CLI 重复业务判断。 */
import { runJob } from '../../platform/tauri/ipc';
import type { DownloadTaskInput, DownloadTaskRecipe } from './downloadTasks';

export function restoreDownloadTaskInput(
  recipe: DownloadTaskRecipe, signal?: AbortSignal
): Promise<DownloadTaskInput> {
  return runJob('restore_task_input', recipe, signal);
}
