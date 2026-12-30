/**
 * CLI 任务卡片的共享类型与只读访问。
 *
 * 存储边界：卡片位于应用数据目录 cli-tasks/<id>.json，由无头 CLI 独占写，
 * GUI 只读本文件中的查询/删除接口；删除判定（锁+心跳）在 Rust 内统一完成。
 * GUI 任务状态绝不能把这些卡片并入会被整包写回的 download-tasks-v6。
 */
import {
  deleteCliTaskCard,
  fetchCliTaskCounts,
  listCliTaskCards,
  readCliTaskCard,
  type CliTaskPage,
  type CliTaskStatusCounts,
} from '../../platform/cliTasks';
import { NativeError } from '../../platform/tauri/ipc';
import type { DownloadTaskRecipe } from './downloadTasks';
import type { ExportProgress, ExportResult } from '../export/exportClip';

/** 删除被拒绝：任务仍存活（锁/心跳新鲜）。CLI 映射为退出码 6，GUI 提示用户。 */
export class CliTaskLiveError extends Error {
  constructor(message = '命令行任务仍在运行，无法删除') {
    super(message);
    this.name = 'CliTaskLiveError';
  }
}

export const CLI_TASK_PAGE_DEFAULT = 100;
export const CLI_TASK_PAGE_LIMIT_MAX = 500;

export type CliTaskCardStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed';

export type CliTaskCard = {
  version: 1;
  origin: 'cli';
  id: string;
  /** 批量运行共享；单任务为 null。 */
  batchId: string | null;
  batchIndex?: number;
  status: CliTaskCardStatus;
  alive?: boolean;
  createdAt: string;
  updatedAt: string;
  /** 运行中由独立定时器刷新；pending/completed 等状态取建卡/终态时间。 */
  heartbeatAt: string;
  title: string;
  bvid: string;
  page: number;
  /**
   * 触发本次导出的完整命令行（建卡时冻结，如 asoul-cut-cli export BV.. --clip ...）。
   * 续传不覆盖（始终保留首次导出命令）；升级前已存在的旧卡片无此字段。
   */
  command?: string;
  /**
   * 冻结配方。批量预建的 pending 占位卡在首次执行前没有 recipe，
   * 续跑时需回批量清单取声明式 spec 重新准备。
   */
  recipe?: DownloadTaskRecipe;
  progress: Partial<ExportProgress> & { stage: string; message?: string };
  error: string | null;
  result?: ExportResult | null;
};

export type CliTaskCardPage = {
  total: number;
  page: number;
  limit: number;
  items: CliTaskCard[];
};

/** 各状态卡片总数；键与 CliTaskCardStatus 一一对应。 */
export type { CliTaskStatusCounts };

/** 宽容解析单张卡片：结构异常返回 null（与 Rust 跳损坏卡片策略对齐）。 */
export function parseCliTaskCard(raw: string): CliTaskCard | null {
  try {
    const value = JSON.parse(raw) as Partial<CliTaskCard>;
    if (
      !value ||
      typeof value !== 'object' ||
      typeof value.id !== 'string' ||
      typeof value.status !== 'string'
    ) {
      return null;
    }
    return value as CliTaskCard;
  } catch {
    return null;
  }
}

/** running 且心跳仍新鲜才算存活；pending 即使有心跳也可被清理/接管。 */
export function isCliTaskAlive(
  card: CliTaskCard
): boolean {
  return card.alive === true;
}

export async function fetchCliTaskCard(id: string): Promise<CliTaskCard> {
  const raw = await readCliTaskCard(id);
  const card = parseCliTaskCard(raw);
  if (!card) throw new Error('任务卡片内容已损坏');
  return card;
}

export async function fetchCliTaskCards(query: {
  status?: CliTaskCardStatus;
  page?: number;
  limit?: number;
}): Promise<CliTaskCardPage> {
  const page: CliTaskPage = await listCliTaskCards({
    status: query.status,
    page: query.page,
    limit: query.limit,
  });
  const items = page.items
    .map(parseCliTaskCard)
    .filter((card): card is CliTaskCard => card !== null);
  return { total: page.total, page: page.page, limit: page.limit, items };
}

/** 全状态卡片计数（原生一次扫描），供任务页 tab 角标在切换前即显示准确总数。 */
export { fetchCliTaskCounts as fetchCliTaskStatusCounts };

/**
 * 删除卡片及其临时工作目录；includeOutput=true 时连成品一起删。
 * 存活任务由 Rust 拒绝，统一转成 CliTaskLiveError（调用方不必感知原生错误码）。
 */
export async function removeCliTaskCard(
  id: string,
  includeOutput = false
): Promise<{ workspaceRemoved: boolean; outputRemoved: boolean }> {
  try {
    return await deleteCliTaskCard(id, includeOutput);
  } catch (error) {
    if (error instanceof NativeError && error.code === 'TASK_BUSY') {
      throw new CliTaskLiveError();
    }
    throw error;
  }
}
