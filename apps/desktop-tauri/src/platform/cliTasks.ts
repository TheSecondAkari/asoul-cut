// GUI CLI 卡片只读/删除契约；没有写卡或锁管理 IPC。
import { call } from './tauri/ipc';

/** 读取单张任务卡片原始 JSON；不存在时 Rust 返回 NOT_FOUND。 */
export const readCliTaskCard = (id: string) =>
  call<string>('cli_task_read', { id });

/**
 * 在系统资源管理器中展示某张 CLI 卡片的成品目录。
 * 走任务 id 溯源的窄展示通道（Rust 从私有卡片取路径，仅 Shell 展示、不回读内容），
 * 不经过通用 open_directory 的授权根校验——CLI 的 --out 只有进程会话级授权。
 */
export const revealCliTaskOutputDirectory = (id: string) =>
  call<void>('cli_task_reveal_directory', { id });

export type CliTaskListParams = {
  status?: string;
  page?: number;
  limit?: number;
};

export type CliTaskPage = {
  total: number;
  page: number;
  limit: number;
  /** 内核卡片投影 JSON，含 alive；前端只做宽容展示。 */
  items: string[];
};

export const listCliTaskCards = (params: CliTaskListParams = {}) =>
  call<CliTaskPage>('cli_task_list', {
    status: params.status ?? null,
    page: params.page ?? 1,
    limit: params.limit ?? 100,
  });

/** 各状态卡片总数（一次原生扫描），仅用于任务页 tab 角标。 */
export type CliTaskStatusCounts = {
  pending: number;
  running: number;
  paused: number;
  completed: number;
  failed: number;
};

export const fetchCliTaskCounts = () =>
  call<CliTaskStatusCounts>('cli_task_counts');

export type CliTaskDeleteResult = {
  workspaceRemoved: boolean;
  outputRemoved: boolean;
};

/**
 * 删除卡片+工作目录；includeOutput 仅在显式传 true 时连成品一起删。
 * 存活任务由 Rust 拒绝（错误 code=TASK_BUSY）。
 */
export const deleteCliTaskCard = (id: string, includeOutput = false) =>
  call<CliTaskDeleteResult>('cli_task_delete', {
    id,
    includeOutput: includeOutput ? true : null,
  });
