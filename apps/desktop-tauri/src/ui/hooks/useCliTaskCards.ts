/**
 * CLI 任务卡片只读加载器。
 *
 * 硬边界：本 hook 的 state 与 useDownloadTasks 完全独立，卡片只在渲染层与
 * GUI 任务合并展示，绝不进入会被 saveDownloadTasks 整包写回的 download-tasks-v6，
 * 也不参与 GUI 队列的忙态判断。轮询间隔保持保守（4 秒），窗口聚焦时立即刷新。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CLI_TASK_PAGE_DEFAULT,
  CLI_TASK_PAGE_LIMIT_MAX,
  fetchCliTaskCards,
  type CliTaskCard,
  type CliTaskCardStatus,
} from '../../services/tasks/cliTaskCards';

/** TaskCenter 分区到卡片状态集合的映射（进行中含 pending/paused）。 */
export type CliCardGroup = 'active' | 'completed' | 'failed';

const groupStatuses: Record<CliCardGroup, CliTaskCardStatus[]> = {
  active: ['pending', 'running', 'paused'],
  completed: ['completed'],
  failed: ['failed'],
};

const pollIntervalMs = 4000;

export type CliTaskCardsView = {
  cards: CliTaskCard[];
  total: number;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  limit: number;
  reload: () => void;
  loadMore: () => void;
  removeLocally: (id: string) => void;
};

export function useCliTaskCards(group: CliCardGroup | null): CliTaskCardsView {
  const [cards, setCards] = useState<CliTaskCard[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(CLI_TASK_PAGE_DEFAULT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (currentLimit: number) => {
      if (!group) return;
      const seq = ++requestSeq.current;
      setLoading(true);
      try {
        // 进行中分区需要三种状态：Rust 每次只支持单状态过滤，并行取后合并。
        const pages = await Promise.all(
          groupStatuses[group].map((status) =>
            fetchCliTaskCards({ status, page: 1, limit: currentLimit })
          )
        );
        if (seq !== requestSeq.current) return;
        const merged = pages
          .flatMap((page) => page.items)
          .sort(
            (a, b) =>
              Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '')
          )
          .slice(0, currentLimit);
        setCards(merged);
        setTotal(pages.reduce((sum, page) => sum + page.total, 0));
        setError(null);
      } catch (caught) {
        if (seq === requestSeq.current) {
          setError(
            caught instanceof Error ? caught.message : '命令行任务加载失败'
          );
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [group]
  );

  // 切换分区时重置分页。
  useEffect(() => {
    setLimit(CLI_TASK_PAGE_DEFAULT);
  }, [group]);

  useEffect(() => {
    if (!group) return;
    void load(limit);
  }, [group, limit, load]);

  // 定时轮询 + 窗口聚焦立即刷新；卸载时通过自增序号让在途结果失效。
  useEffect(() => {
    if (!group) return;
    const timer = window.setInterval(() => void load(limit), pollIntervalMs);
    const onFocus = () => void load(limit);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      requestSeq.current++;
    };
  }, [group, limit, load]);

  const hasMore = cards.length < total && limit < CLI_TASK_PAGE_LIMIT_MAX;

  const loadMore = useCallback(() => {
    setLimit((current) =>
      Math.min(CLI_TASK_PAGE_LIMIT_MAX, current + CLI_TASK_PAGE_DEFAULT)
    );
  }, []);

  const removeLocally = useCallback((id: string) => {
    setCards((current) => current.filter((card) => card.id !== id));
    setTotal((current) => Math.max(0, current - 1));
  }, []);

  return {
    cards,
    total,
    loading,
    error,
    hasMore,
    limit,
    reload: () => void load(limit),
    loadMore,
    removeLocally,
  };
}
