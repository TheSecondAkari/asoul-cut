/**
 * CLI 任务卡全分区计数加载器。
 *
 * 与 useCliTaskCards 分离：列表 hook 只拉当前 tab 的卡片，而角标必须在用户
 * 切换 tab 之前就显示各分区总数，因此本 hook 常驻轮询原生一次扫描出的全状态
 * 计数。计数只用于展示，失败时保留上次结果，不打扰用户（列表错误仍由
 * useCliTaskCards 在分区内提示）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchCliTaskStatusCounts,
  type CliTaskStatusCounts,
} from '../../services/tasks/cliTaskCards';

const pollIntervalMs = 4000;

const emptyCounts: CliTaskStatusCounts = {
  pending: 0,
  running: 0,
  paused: 0,
  completed: 0,
  failed: 0,
};

export type CliTaskCountsView = {
  counts: CliTaskStatusCounts;
  /** 删除卡片等本地变更后立即重拉，避免角标等待下一次轮询。 */
  reload: () => void;
};

export function useCliTaskCounts(): CliTaskCountsView {
  const [counts, setCounts] = useState<CliTaskStatusCounts>(emptyCounts);
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      const next = await fetchCliTaskStatusCounts();
      if (seq !== requestSeq.current) return;
      setCounts(next);
    } catch {
      // 角标计数静默降级：保留上次计数，等待下一次轮询纠正。
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), pollIntervalMs);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      requestSeq.current++;
    };
  }, [load]);

  return { counts, reload: () => void load() };
}
