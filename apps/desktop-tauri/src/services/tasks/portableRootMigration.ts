import type { DesktopSettings } from '../settings/settings';
import type { DownloadTask } from './downloadTasks';
import {
  getStructuralPortableAppRoot,
  resolveDefaultWorkspaceInfo,
  resolveTaskWorkspaceRoot,
} from './taskWorkspace';
import { joinPath } from '../../platform/filesystem';

const portableCacheDirectoryName = 'cache';
const tasksDirectoryName = 'tasks';

// Windows 绿色版整包移动检测与任务记录改写。
// 物理分片随文件夹一起移动，这里只做持久化绝对路径的前缀改写，
// 分片能否复用仍由既有的轨道指纹/分块校验把关。

export type PortableMovePlan = {
  oldRoot: string;
  newRoot: string;
  affectedTasks: Pick<DownloadTask, 'id' | 'workspaceRoot'>[];
  customDirectoryInside: boolean;
};

export type PortableMoveChoice = 'follow' | 'discard';

function normalizeForCompare(path: string): string {
  return path
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function isInside(path: string, root: string): boolean {
  const normalizedPath = normalizeForCompare(path);
  const normalizedRoot = normalizeForCompare(root);
  return (
    normalizedPath === normalizedRoot ||
    normalizedPath.startsWith(`${normalizedRoot}/`)
  );
}

// 按路径组件边界替换前缀，保留原分隔符写法；不匹配时返回 null。
function replaceRootPrefix(
  target: string,
  oldRoot: string,
  newRoot: string
): string | null {
  if (target.toLowerCase() === oldRoot.toLowerCase()) {
    return newRoot;
  }
  if (
    target.toLowerCase().startsWith(oldRoot.toLowerCase()) &&
    (target.charAt(oldRoot.length) === '\\' ||
      target.charAt(oldRoot.length) === '/')
  ) {
    return newRoot + target.slice(oldRoot.length);
  }
  return null;
}

export async function detectPortableRootMove(
  settings: DesktopSettings,
  tasks: DownloadTask[]
): Promise<PortableMovePlan | null> {
  const currentRoot = await getStructuralPortableAppRoot();
  const previousRoot = settings.lastPortableRoot;
  if (!currentRoot || !previousRoot) {
    return null;
  }
  if (normalizeForCompare(previousRoot) === normalizeForCompare(currentRoot)) {
    return null;
  }
  // 已完成任务的工作目录在成功时已永久删除，记录里的旧路径不会再被使用，
  // 不计入受影响对象，也不应为它们触发移动弹窗。
  const affectedTasks = tasks
    .filter(
      (task) =>
        task.status !== 'completed' && isInside(task.workspaceRoot, previousRoot)
    )
    .map((task) => ({ id: task.id, workspaceRoot: task.workspaceRoot }));
  const customDirectoryInside = Boolean(
    settings.temporaryDirectory &&
      isInside(settings.temporaryDirectory, previousRoot)
  );
  if (affectedTasks.length === 0 && !customDirectoryInside) {
    return null;
  }
  return {
    oldRoot: previousRoot,
    newRoot: currentRoot,
    affectedTasks,
    customDirectoryInside,
  };
}

export type PortableMoveResult = {
  settings: DesktopSettings;
  tasks: DownloadTask[];
  // discard 选择下，需要在新位置删除工作目录的任务（由 UI 层调用既有清理）。
  discardTargets: { taskId: string; workspaceRoot: string }[];
};

export async function applyPortableRootMove(params: {
  plan: PortableMovePlan;
  settings: DesktopSettings;
  tasks: DownloadTask[];
  choice: PortableMoveChoice;
  rememberAutoFollow: boolean;
}): Promise<PortableMoveResult> {
  const { plan, settings, tasks, choice, rememberAutoFollow } = params;

  // 先改写位于旧程序目录内的自定义临时目录，再分别解析两种基目录的新根。
  let nextCustomDirectory = settings.temporaryDirectory;
  if (plan.customDirectoryInside && settings.temporaryDirectory) {
    nextCustomDirectory =
      replaceRootPrefix(
        settings.temporaryDirectory,
        plan.oldRoot,
        plan.newRoot
      ) ?? settings.temporaryDirectory;
  }

  const defaultInfo = await resolveDefaultWorkspaceInfo();
  const oldDefaultTasksRoot = await joinPath(
    plan.oldRoot,
    portableCacheDirectoryName,
    tasksDirectoryName
  );
  const oldCustomTasksRoot = plan.customDirectoryInside
    ? await resolveTaskWorkspaceRoot(settings.temporaryDirectory)
    : null;
  const newCustomTasksRoot = plan.customDirectoryInside
    ? await resolveTaskWorkspaceRoot(nextCustomDirectory)
    : null;

  const affectedIds = new Set(plan.affectedTasks.map((task) => task.id));
  const discardTargets: PortableMoveResult['discardTargets'] = [];

  const nextTasks = tasks.map((task) => {
    if (!affectedIds.has(task.id)) {
      return task;
    }
    let nextRoot = defaultInfo.tasksRoot;
    if (
      plan.customDirectoryInside &&
      oldCustomTasksRoot &&
      newCustomTasksRoot &&
      isInside(task.workspaceRoot, oldCustomTasksRoot)
    ) {
      nextRoot =
        replaceRootPrefix(
          task.workspaceRoot,
          oldCustomTasksRoot,
          newCustomTasksRoot
        ) ?? defaultInfo.tasksRoot;
    } else if (isInside(task.workspaceRoot, oldDefaultTasksRoot)) {
      // 新程序目录可写时目标就是 <新目录>\cache\tasks，分片随移动到位；
      // 不可写（如 Program Files）时 defaultInfo 已回退系统 cache，
      // 旧分片无法复用，执行链在找不到校验分片时自然全量重下。
      nextRoot =
        replaceRootPrefix(
          task.workspaceRoot,
          oldDefaultTasksRoot,
          defaultInfo.tasksRoot
        ) ?? defaultInfo.tasksRoot;
    }
    const migratedTask = {
      ...task,
      workspaceRoot: nextRoot,
      recipe: task.recipe
        ? { ...task.recipe, workspaceRoot: nextRoot }
        : undefined,
    };
    if (choice === 'discard') {
      discardTargets.push({
        taskId: task.id,
        workspaceRoot: migratedTask.workspaceRoot,
      });
    }
    return migratedTask;
  });

  return {
    settings: {
      ...settings,
      temporaryDirectory: nextCustomDirectory,
      lastPortableRoot: plan.newRoot,
      autoFollowPortableRoot:
        rememberAutoFollow || settings.autoFollowPortableRoot,
    },
    tasks: nextTasks,
    discardTargets,
  };
}
