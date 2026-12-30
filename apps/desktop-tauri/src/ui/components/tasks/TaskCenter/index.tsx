/**
 * TaskCenter —— 下载任务页容器。
 * 服务范围：App 主视图（activeView === 'tasks'）。
 * 职责：待下载/进行中/已完成/失败筛选、搜索、勾选集合、批量开始校验编排；
 * 待下载分区与任务行分别下沉到 DraftSection 与 TaskRow。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock3, Trash2 } from 'lucide-react';
import type { DownloadDraft } from '../../../../services/tasks/downloadDrafts';
import type { DownloadTask } from '../../../../services/tasks/downloadTasks';
import { useCliTaskCards } from '../../../hooks/useCliTaskCards';
import { useCliTaskCounts } from '../../../hooks/useCliTaskCounts';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import { DraftSection } from '../DraftSection';
import { TaskRow } from '../TaskRow';
import { CliTaskRow } from '../CliTaskRow';
import './index.css';

type TaskFilter =
  | 'draft'
  | 'all'
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed';

const filters: Array<{ value: TaskFilter; label: string }> = [
  { value: 'draft', label: '待下载' },
  { value: 'all', label: '进行中' },
  { value: 'completed', label: '已完成' },
  { value: 'failed', label: '失败' },
];

export function TaskCenter({
  tasks,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onClearCompleted,
  onError,
  drafts,
  draftBusy,
  identityVersion,
  focusIds,
  onEditDrafts,
  onStartDrafts,
  onRemoveDraft,
  onWithdraw,
}: {
  drafts: DownloadDraft[];
  draftBusy: boolean;
  identityVersion: number;
  focusIds: string[];
  onEditDrafts: (
    items: Array<Partial<DownloadDraft> & { id: string }>
  ) => Promise<void>;
  onStartDrafts: (
    ids: string[],
    signal?: AbortSignal
  ) => Promise<{ started: number; errors: Record<string, string> }>;
  onRemoveDraft: (id: string) => Promise<void>;
  onWithdraw: (id: string) => Promise<void>;
  tasks: DownloadTask[];
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onRemove: (taskId: string) => void;
  onClearCompleted: () => void;
  onError: (message: string) => void;
}) {
  const [filter, setFilter] = useState<TaskFilter>('draft');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [startErrors, setStartErrors] = useState<Record<string, string>>({});
  // 只有本次触发的卡片显示 loading；全局 draftBusy 仍禁用其余卡片交互。
  const [startingIds, setStartingIds] = useState<Set<string>>(new Set());
  // 删除只锁这一张卡，避免全局 draftBusy 让整页闪一下。
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
  const startController = useRef<AbortController | null>(null);
  useEffect(() => () => startController.current?.abort(), []);

  // 从添加窗口新建草稿后：切到待下载、勾选并滚动定位新卡片。
  useEffect(() => {
    if (!focusIds.length) return;
    setFilter('draft');
    setSelected(new Set(focusIds));
    setSearch('');
    requestAnimationFrame(() =>
      document
        .getElementById(`draft-${focusIds[0]}`)
        ?.scrollIntoView({ block: 'nearest' })
    );
  }, [focusIds]);

  const shownDrafts = drafts.filter((d) =>
    `${d.video.title} ${d.video.bvid} ${d.part.title}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );
  const selectedDrafts = drafts.filter((d) => selected.has(d.id));
  const hasCompleted = tasks.some((task) => task.status === 'completed');

  /** 批量开始：成功完成的草稿会被移除，失败原因回填到对应卡片；组件卸载随 controller 中止。 */
  async function start(ids: string[]) {
    if (startController.current) return;
    const controller = new AbortController();
    startController.current = controller;
    setStartErrors({});
    setStartingIds(new Set(ids));
    try {
      const result = await onStartDrafts(ids, controller.signal);
      setStartErrors(result.errors);
    } catch (error) {
      onError(error instanceof Error ? error.message : '保存任务失败');
    } finally {
      startController.current = null;
      setStartingIds(new Set());
    }
  }

  const visibleTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (
          !`${task.title} ${task.bvid}`
            .toLowerCase()
            .includes(search.toLowerCase())
        )
          return false;
        if (filter === 'all')
          return ['pending', 'running', 'paused'].includes(task.status);
        return task.status === filter;
      }),
    [filter, tasks, search]
  );

  // CLI 卡片：独立 state、仅渲染层合并，绝不并入上方 tasks（那会被整包写回 KV）。
  const cliGroup =
    filter === 'all'
      ? 'active'
      : filter === 'completed'
      ? 'completed'
      : filter === 'failed'
      ? 'failed'
      : null;
  const cliView = useCliTaskCards(cliGroup);
  // 全分区计数常驻拉取，角标在切 tab 前就显示准确总数（列表仍只拉当前分区）。
  const { counts: cliCounts, reload: reloadCliCounts } = useCliTaskCounts();
  const visibleCliCards = useMemo(() => {
    if (!cliGroup) return [];
    const keyword = search.toLowerCase();
    return cliView.cards.filter((card) =>
      `${card.title} ${card.bvid}`.toLowerCase().includes(keyword)
    );
  }, [cliGroup, cliView.cards, search]);

  // GUI 任务与 CLI 卡片按更新时间倒序交错；两类记录互不参与对方的状态判断。
  const mergedEntries = useMemo(() => {
    type Entry =
      | { kind: 'gui'; key: string; updatedAt: string; task: DownloadTask }
      | {
          kind: 'cli';
          key: string;
          updatedAt: string;
          card: (typeof visibleCliCards)[number];
        };
    const entries: Entry[] = [
      ...visibleTasks.map((task) => ({
        kind: 'gui' as const,
        key: task.id,
        updatedAt: task.updatedAt,
        task,
      })),
      ...visibleCliCards.map((card) => ({
        kind: 'cli' as const,
        key: `cli-${card.id}`,
        updatedAt: card.updatedAt,
        card,
      })),
    ];
    return entries.sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
  }, [visibleTasks, visibleCliCards]);

  // CLI 角标计数来自独立的全状态轮询，与当前停留在哪个 tab 无关；
  // 进行中分区与列表/筛选保持同一组状态（pending/running/paused）。
  const cliCountFor = (value: TaskFilter): number => {
    if (value === 'all')
      return cliCounts.pending + cliCounts.running + cliCounts.paused;
    if (value === 'completed') return cliCounts.completed;
    if (value === 'failed') return cliCounts.failed;
    return 0;
  };

  function toggleAll(checked: boolean, visibleDrafts: DownloadDraft[]) {
    setSelected((current) => {
      const next = new Set(current);
      visibleDrafts.forEach((d) =>
        checked ? next.add(d.id) : next.delete(d.id)
      );
      return next;
    });
  }

  return (
    <div className="view-stack view-tasks">
      <section className="surface task-center">
        <div className="list-toolbar">
          <div className="segmented-control" role="tablist">
            {filters.map((item) => {
              const count =
                item.value === 'draft'
                  ? drafts.length
                  : tasks.filter((task) => {
                      if (item.value === 'all')
                        return ['pending', 'running', 'paused'].includes(
                          task.status
                        );
                      return task.status === item.value;
                    }).length + cliCountFor(item.value);
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={filter === item.value}
                  className={filter === item.value ? 'active' : undefined}
                  onClick={() => setFilter(item.value)}
                >
                  {item.label}
                  <span>{count}</span>
                </button>
              );
            })}
          </div>
          <div className="toolbar-side">
            {filter === 'completed' && hasCompleted && (
              <Button
                variant="text"
                icon={<Trash2 size={15} />}
                onClick={onClearCompleted}
              >
                清除已下载记录
              </Button>
            )}
            <Input
              aria-label="搜索任务"
              placeholder="搜索任务"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {filter === 'draft' && (
          <DraftSection
            shownDrafts={shownDrafts}
            selectedDrafts={selectedDrafts}
            selected={selected}
            draftBusy={draftBusy}
            startingIds={startingIds}
            removingIds={removingIds}
            identityVersion={identityVersion}
            startErrors={startErrors}
            onToggleAll={toggleAll}
            onStopStart={() => startController.current?.abort()}
            onToggleOne={(id) =>
              setSelected((current) => {
                const next = new Set(current);
                next.has(id) ? next.delete(id) : next.add(id);
                return next;
              })
            }
            onStart={(ids) => void start(ids)}
            onEditDraft={async (item) => {
              await onEditDrafts([item]);
              setStartErrors((current) => {
                const next = { ...current };
                delete next[item.id];
                return next;
              });
            }}
            onRemoveDraft={async (id) => {
              setRemovingIds((current) => new Set(current).add(id));
              try {
                await onRemoveDraft(id);
              } finally {
                setRemovingIds((current) => {
                  const next = new Set(current);
                  next.delete(id);
                  return next;
                });
              }
            }}
            onError={onError}
          />
        )}

        {filter === 'draft' ? null : mergedEntries.length === 0 ? (
          <div className="empty-state task-empty">
            <Clock3 size={34} strokeWidth={1.5} />
            <p>暂无任务</p>
          </div>
        ) : (
          <div className="task-list">
            {mergedEntries.map((entry) =>
              entry.kind === 'gui' ? (
                <TaskRow
                  key={entry.key}
                  task={entry.task}
                  draftBusy={draftBusy}
                  onPause={onPause}
                  onResume={onResume}
                  onRetry={onRetry}
                  onRemove={onRemove}
                  onWithdraw={onWithdraw}
                  onError={onError}
                />
              ) : (
                <CliTaskRow
                  key={entry.key}
                  card={entry.card}
                  onError={onError}
                  onRemoved={(id) => {
                    cliView.removeLocally(id);
                    reloadCliCounts();
                  }}
                />
              )
            )}
            {cliView.error && (
              <p className="cli-tasks-warning">
                命令行任务刷新失败：{cliView.error}
              </p>
            )}
            {cliView.hasMore && (
              <Button
                variant="text"
                className="cli-load-more"
                loading={cliView.loading}
                onClick={cliView.loadMore}
              >
                {`加载更早的 100 条命令行任务（当前 ${cliView.cards.length}/${cliView.total}）`}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
