/**
 * 任务与草稿队列编排 hook（下载任务页与 DEV 回归面板共用的唯一调度入口）。
 * 服务范围：App 顶层持有，向 TaskCenter、DevRegression 提供草稿编辑、
 * 排队/恢复/暂停/继续/重试/移除与持久化能力。
 * 设计约束：调度 effect 与草稿事务共享本文件内的一组 refs，不做进一步拆分；
 * 纯错误处理见 utils/taskErrors。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDownloadTask,
  loadDownloadHistory,
  saveDownloadTasks,
  nextDownloadTask,
  transitionDownloadTask,
  validateTaskWithdrawal,
  taskErrorCode,
  type TaskAction,
  type DownloadTask,
  type DownloadTaskInput,
} from '../../services/tasks/downloadTasks';
import {
  exportDownloadTask,
  removeDownloadOutputFile,
  removeDownloadTaskArtifacts,
  type ExportResult,
} from '../../services/export/exportClip';
import { restoreDownloadTaskInput } from '../../services/tasks/taskRecovery';
import { isMetadataBlockedError } from '../../services/bilibili/metadataErrors';
import {
  type DownloadDraft,
  prepareDraftInput,
  draftError,
} from '../../services/tasks/downloadDrafts';
import { assertControllerActive, getTaskError } from '../utils/taskErrors';
import { reportDiagnostic } from '../../services/diagnostics/diagnostics';

/** 失败落库的同时写入诊断日志，供用户事后导出排查。 */
function reportTaskFailure(
  task: DownloadTask,
  code: string,
  message: string
): void {
  reportDiagnostic({
    level: code === 'CANCELLED' ? 'WARN' : 'ERROR',
    event: 'task.failure',
    taskId: task.id,
    stage: task.progress?.stage,
    code,
    message: `${message} | bvid=${task.bvid} cid=${
      task.recipe?.cid ?? '-'
    } scope=${task.scope} kind=${task.outputKind} output=${
      task.outputDirectory
    } filename=${task.outputFilename} workspace=${task.workspaceRoot}`,
  });
}

export function useDownloadTasks(options: {
  ready: boolean;
  workspaceRoot: string | null;
  // 启动迁移（便携目录移动检测）完成前不读取/持久化历史，避免旧路径记录
  // 在弹窗等待期间覆盖迁移后的存储。
  historyEnabled: boolean;
}) {
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [nextTask, setNextTask] = useState<{
    id: string | null;
    key: string;
  } | null>(null);
  const [drafts, setDrafts] = useState<DownloadDraft[]>([]);
  const draftsRef = useRef(drafts);
  const [draftBusy, setDraftBusy] = useState(false);
  const draftLock = useRef(false);
  const draftStarting = useRef(false);
  const draftWrites = useRef(0);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const inputs = useRef(new Map<string, DownloadTaskInput>());
  const controllers = useRef(new Map<string, AbortController>());
  // 任务被移除时用于等待运行链真正退出（abort 后进程结束/finally 清理完成）。
  const stopSignals = useRef(new Map<string, () => void>());
  const removingTaskIds = useRef(new Set<string>());
  const pauseRequestedIds = useRef(new Set<string>());
  const completedResults = useRef(new Map<string, ExportResult>());
  const runningTaskId = useRef<string | null>(null);
  const persistenceQueue = useRef(Promise.resolve());
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const stagedBatch = useRef<DownloadTask[]>([]);
  const batching = useRef(false);
  const queueKey = tasks.map((t) => `${t.id}:${t.status}`).join('|');

  function persistenceSnapshot(): DownloadTask[] {
    const current = tasksRef.current;
    return [
      ...stagedBatch.current.filter(
        (item) => !current.some((task) => task.id === item.id)
      ),
      ...current,
    ];
  }

  useEffect(() => {
    if (
      stagedBatch.current.length &&
      stagedBatch.current.every((item) =>
        tasks.some((task) => task.id === item.id)
      )
    ) {
      stagedBatch.current = [];
      batching.current = false;
    }
  }, [tasks]);

  useEffect(() => {
    if (!options.historyEnabled) {
      return;
    }
    let active = true;
    setHistoryLoaded(false);
    setHistoryError(null);
    void loadDownloadHistory()
      .then(({ tasks: history, drafts: savedDrafts }) => {
        if (!active) return;
        draftsRef.current = savedDrafts;
        setDrafts(savedDrafts);
        setTasks((current) => [
          ...current,
          ...history.filter(
            (record) => !current.some((task) => task.id === record.id)
          ),
        ]);
        setHistoryLoaded(true);
      })
      .catch((error) => {
        if (active) setHistoryError(getTaskError(error));
      });
    return () => {
      active = false;
      for (const controller of controllers.current.values()) {
        controller.abort();
      }
    };
  }, [options.historyEnabled, historyAttempt]);

  const persistenceKey = tasks
    .map(
      (task) =>
        `${task.id}:${task.status}:${task.error ?? ''}:${
          task.result?.outputPath ?? ''
        }`
    )
    .join('|');

  useEffect(() => {
    if (!options.historyEnabled || !historyLoaded) return;
    persistenceQueue.current = persistenceQueue.current
      .catch(() => undefined)
      .then(() => saveDownloadTasks(persistenceSnapshot(), draftsRef.current))
      .then(() => setPersistenceError(null));
    // An explicit batch save reports errors to its caller; automatic saves
    // must not create an unhandled rejection.
    void persistenceQueue.current.catch((error) =>
      setPersistenceError(getTaskError(error))
    );
  }, [options.historyEnabled, historyLoaded, persistenceKey]);

  const updateTask = useCallback(
    (taskId: string, update: (current: DownloadTask) => DownloadTask): void => {
      setTasks((current) =>
        current.map((task) => (task.id === taskId ? update(task) : task))
      );
    },
    []
  );

  const transitionTask = useCallback(
    async (
      taskId: string,
      action: TaskAction,
      details: { code?: string; message?: string; result?: ExportResult } = {}
    ): Promise<void> => {
      const snapshot = tasksRef.current.find((t) => t.id === taskId);
      if (!snapshot) return;
      const patch = await transitionDownloadTask(snapshot, action, details);
      const latest = tasksRef.current.find((t) => t.id === taskId);
      if (!latest || latest.status !== snapshot.status) {
        throw new Error('任务状态已变化，请重试');
      }
      // await 返回前更新调度快照；React 提交可能晚于下一步原生调用。
      tasksRef.current = tasksRef.current.map((t) =>
        t.id === taskId ? { ...t, ...patch } : t
      );
      updateTask(taskId, (current) =>
        current.status === snapshot.status ? { ...current, ...patch } : current
      );
    },
    [updateTask]
  );

  useEffect(() => {
    let active = true;
    void nextDownloadTask(tasksRef.current, [...removingTaskIds.current])
      .then((id) => {
        if (active) setNextTask({ id, key: queueKey });
      })
      .catch((error) => {
        if (active) setPersistenceError(getTaskError(error));
      });
    return () => {
      active = false;
    };
  }, [queueKey]);

  useEffect(() => {
    if (
      !options.ready ||
      !options.historyEnabled ||
      !historyLoaded ||
      batching.current ||
      draftLock.current ||
      runningTaskId.current ||
      removingTaskIds.current.size > 0
    ) {
      return;
    }
    if (nextTask?.key !== queueKey) return;
    const task = tasks.find(
      (candidate) =>
        candidate.id === nextTask.id && candidate.status === 'pending'
    );
    if (!task) return;
    const input = inputs.current.get(task.id);
    if (!input) {
      if (!task.recipe) {
        void transitionTask(task.id, 'failure', {
          message: '任务执行信息已失效，请重新添加',
        }).catch((error) => setPersistenceError(getTaskError(error)));
        return;
      }

      const controller = new AbortController();
      runningTaskId.current = task.id;
      controllers.current.set(task.id, controller);
      void transitionTask(task.id, 'start', { message: '重新解析任务资源' })
        .then(() => restoreDownloadTaskInput(task.recipe!, controller.signal))
        .then(async (restoredInput) => {
          assertControllerActive(controller);
          inputs.current.set(task.id, restoredInput);
          await transitionTask(task.id, 'restored');
        })
        .catch(async (error) => {
          if (removingTaskIds.current.has(task.id)) return;
          const cancelled =
            pauseRequestedIds.current.has(task.id) || controller.signal.aborted;
          reportTaskFailure(
            task,
            cancelled ? 'CANCELLED' : taskErrorCode(error),
            pauseRequestedIds.current.has(task.id)
              ? '任务已暂停'
              : getTaskError(error)
          );
          await transitionTask(task.id, 'failure', {
            code: cancelled ? 'CANCELLED' : taskErrorCode(error),
            message: pauseRequestedIds.current.has(task.id)
              ? undefined
              : getTaskError(error),
          }).catch((failure) => setPersistenceError(getTaskError(failure)));
        })
        .finally(() => {
          controllers.current.delete(task.id);
          runningTaskId.current = null;
          pauseRequestedIds.current.delete(task.id);
          stopSignals.current.get(task.id)?.();
          stopSignals.current.delete(task.id);
          setTasks((current) => [...current]);
        });
      return;
    }

    const controller = new AbortController();
    runningTaskId.current = task.id;
    controllers.current.set(task.id, controller);
    void transitionTask(task.id, 'start')
      .then(() =>
        exportDownloadTask({
          taskId: task.id,
          ...input,
          workspaceRoot: task.workspaceRoot,
          signal: controller.signal,
          onProgress: (progress) => {
            updateTask(task.id, (current) => ({
              ...current,
              progress: {
                ...progress,
                downloadedBytes:
                  progress.downloadedBytes === undefined
                    ? current.progress.downloadedBytes
                    : Math.max(
                        current.progress.downloadedBytes ?? 0,
                        progress.downloadedBytes
                      ),
                totalBytes:
                  progress.totalBytes === undefined
                    ? current.progress.totalBytes
                    : Math.max(
                        current.progress.totalBytes ?? 0,
                        progress.totalBytes
                      ),
              },
              updatedAt: new Date().toISOString(),
            }));
          },
        })
      )
      .then(async (result) => {
        if (removingTaskIds.current.has(task.id)) {
          throw new Error('任务正在取消并删除');
        }
        inputs.current.delete(task.id);
        completedResults.current.set(task.id, result);
        await transitionTask(task.id, 'complete', { result });
      })
      .catch(async (error) => {
        if (removingTaskIds.current.has(task.id)) return;
        const cancelled =
          pauseRequestedIds.current.has(task.id) || controller.signal.aborted;
        reportTaskFailure(
          task,
          cancelled ? 'CANCELLED' : taskErrorCode(error),
          pauseRequestedIds.current.has(task.id)
            ? '任务已暂停'
            : getTaskError(error)
        );
        await transitionTask(task.id, 'failure', {
          code: cancelled ? 'CANCELLED' : taskErrorCode(error),
          message: pauseRequestedIds.current.has(task.id)
            ? undefined
            : getTaskError(error),
        }).catch((failure) => setPersistenceError(getTaskError(failure)));
      })
      .finally(() => {
        controllers.current.delete(task.id);
        runningTaskId.current = null;
        pauseRequestedIds.current.delete(task.id);
        stopSignals.current.get(task.id)?.();
        stopSignals.current.delete(task.id);
        setTasks((current) => [...current]);
      });
  }, [
    historyLoaded,
    options.historyEnabled,
    options.ready,
    tasks,
    nextTask,
    queueKey,
    updateTask,
    transitionTask,
  ]);

  const enqueue = useCallback(
    async (
      input: DownloadTaskInput,
      signal?: AbortSignal
    ): Promise<DownloadTask> => {
      if (!options.workspaceRoot || !historyLoaded) {
        throw new Error('任务历史或临时目录尚未准备完成，请稍后重试');
      }
      const task = await createDownloadTask(input, options.workspaceRoot);
      if (signal?.aborted) throw new DOMException('任务已停止', 'AbortError');
      inputs.current.set(task.id, input);
      setTasks((current) => [task, ...current]);
      return task;
    },
    [historyLoaded, options.workspaceRoot]
  );

  const enqueueBatch = useCallback(
    async (batch: DownloadTaskInput[]): Promise<DownloadTask[]> => {
      if (!options.workspaceRoot || !historyLoaded) {
        throw new Error('任务历史或临时目录尚未准备完成，请稍后重试');
      }
      if (batching.current) throw new Error('正在添加上一批任务，请稍后重试');
      if (!batch.length) return [];
      const seen = new Set<string>();
      for (const input of batch) {
        const { selection, scope, outputKind } = input.plan;
        const key = `${selection.video.bvid}:${selection.part.cid}`;
        if (seen.has(key)) {
          throw new Error('批量任务包含重复分 P');
        }
        seen.add(key);
      }
      batching.current = true;
      const created: DownloadTask[] = [];
      try {
        for (const input of batch)
          created.push(await createDownloadTask(input, options.workspaceRoot));
      } catch (error) {
        batching.current = false;
        throw error;
      }
      stagedBatch.current = [...created].reverse();
      try {
        const save = persistenceQueue.current
          .catch(() => undefined)
          .then(() =>
            saveDownloadTasks(persistenceSnapshot(), draftsRef.current)
          );
        persistenceQueue.current = save;
        await save;
        // Do not retain signed URLs for a potentially long queue. Each task
        // reconstructs its exact frozen tracks immediately before execution.
        setTasks((current) => [...created].reverse().concat(current));
        return created;
      } catch (error) {
        stagedBatch.current = [];
        batching.current = false;
        setTasks((current) => [...current]);
        throw error;
      }
    },
    [historyLoaded, options.workspaceRoot]
  );

  const pause = useCallback(
    (taskId: string): void => {
      pauseRequestedIds.current.add(taskId);
      const controller = controllers.current.get(taskId);
      if (controller) {
        controller.abort();
        return;
      }
      void transitionTask(taskId, 'pause').catch((error) =>
        setPersistenceError(getTaskError(error))
      );
      pauseRequestedIds.current.delete(taskId);
    },
    [transitionTask]
  );

  const resume = useCallback(
    (taskId: string): void => {
      // Resume must refresh signed media URLs and revalidate the selected
      // track before any checkpointed chunks are reused.
      inputs.current.delete(taskId);
      void transitionTask(taskId, 'resume').catch((error) =>
        setPersistenceError(getTaskError(error))
      );
    },
    [transitionTask]
  );

  const retry = useCallback(
    (taskId: string): void => {
      inputs.current.delete(taskId);
      void transitionTask(taskId, 'retry').catch((error) =>
        setPersistenceError(getTaskError(error))
      );
    },
    [transitionTask]
  );

  // 返回 null 表示清理成功（或无残留）；返回字符串为需要展示给用户的
  // 残留目录警告。运行中的任务会先 abort 并等待执行链退出（进程结束、
  // 任务临时目录完成清理）后再移除记录，避免"列表已清空但下载仍在落盘"。
  const remove = useCallback(
    async (
      taskId: string,
      options: { removeOutput?: boolean } = {}
    ): Promise<string | null> => {
      const taskBeforeStop = tasks.find((candidate) => candidate.id === taskId);
      removingTaskIds.current.add(taskId);
      setTasks((current) => [...current]);
      const controller = controllers.current.get(taskId);

      let stopped: Promise<boolean> = Promise.resolve(true);
      if (controller) {
        stopped = new Promise<boolean>((resolve) => {
          const timer = window.setTimeout(() => {
            stopSignals.current.delete(taskId);
            resolve(false);
          }, 10000);
          stopSignals.current.set(taskId, () => {
            window.clearTimeout(timer);
            resolve(true);
          });
        });
        controller.abort();
      }

      if (!controller) {
        inputs.current.delete(taskId);
      }

      if (!(await stopped)) {
        removingTaskIds.current.delete(taskId);
        return '任务停止超时，已保留任务记录和临时目录，请稍后重试清理';
      }
      const completedResult = completedResults.current.get(taskId);
      const task =
        taskBeforeStop && completedResult
          ? { ...taskBeforeStop, result: completedResult }
          : taskBeforeStop;
      if (!task) {
        removingTaskIds.current.delete(taskId);
        setTasks((current) => [...current]);
        return null;
      }

      // 清理产物失败（例如任务来自旧仓库目录、路径已不在授权范围）只记账，
      // 仍移除任务记录，避免一条残留让整批回归任务无法清理。
      const warnings: string[] = [];
      if (options.removeOutput && task.result?.outputPath) {
        const paths = task.outputKind === 'danmaku'
          ? [task.result.outputPath, task.result.danmakuXmlPath, task.result.danmakuAssPath]
          : [task.result.outputPath];
        for (const path of new Set(paths)) {
          if (!path) continue;
          try {
            await removeDownloadOutputFile(path);
          } catch (error) {
            const message =
              error instanceof Error ? error.message : '删除失败';
            warnings.push(`成品未删除：${path}（${message}）`);
          }
        }
      }
      try {
        await removeDownloadTaskArtifacts(task.workspaceRoot, task.id);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '删除失败';
        warnings.push(`任务临时文件未删除：${message}`);
      }

      inputs.current.delete(taskId);
      completedResults.current.delete(taskId);
      setTasks((current) =>
        current.filter((candidate) => candidate.id !== taskId)
      );
      removingTaskIds.current.delete(taskId);
      return warnings.length ? warnings.join('；') : null;
    },
    [tasks, updateTask, transitionTask]
  );

  const clearCompleted = useCallback((): void => {
    for (const task of tasks) {
      if (task.status === 'completed') {
        completedResults.current.delete(task.id);
      }
    }
    setTasks((current) =>
      current.filter((task) => task.status !== 'completed')
    );
  }, [tasks]);

  // Serialize draft edits and transfers with running-task persistence. Do not expose
  // an executable task until its whole snapshot has been durably written.
  async function draftTransaction(
    change: (
      current: DownloadDraft[],
      currentTasks: DownloadTask[]
    ) =>
      | { drafts: DownloadDraft[]; tasks: DownloadTask[] }
      | Promise<{ drafts: DownloadDraft[]; tasks: DownloadTask[] }>,
    options: { silent?: boolean } = {}
  ): Promise<void> {
    if (!historyLoaded || draftStarting.current || batching.current)
      throw new Error('正在保存任务，请稍后重试');
    const silent = options.silent === true;
    draftWrites.current++;
    draftLock.current = true;
    if (!silent) setDraftBusy(true);
    const save = persistenceQueue.current
      .catch(() => undefined)
      .then(async () => {
        const before = tasksRef.current;
        const next = await change(draftsRef.current, before);
        await saveDownloadTasks(next.tasks, next.drafts);
        draftsRef.current = next.drafts;
        setDrafts(next.drafts);
        // A running task can finish while storage is awaiting native IO. Apply only
        // membership changes, retaining the newest progress/status for existing IDs.
        const removed = new Set(
          before
            .filter((t) => !next.tasks.some((n) => n.id === t.id))
            .map((t) => t.id)
        );
        const added = next.tasks.filter(
          (t) => !before.some((old) => old.id === t.id)
        );
        setTasks((current) => [
          ...added,
          ...current.filter((t) => !removed.has(t.id)),
        ]);
        setPersistenceError(null);
      });
    persistenceQueue.current = save;
    try {
      await save;
    } catch (error) {
      setPersistenceError(getTaskError(error));
      throw error;
    } finally {
      draftWrites.current--;
      draftLock.current = draftWrites.current > 0;
      // 静默编辑（改时间/文件名等高频操作）只维护 ref 锁，不驱动全局 busy
      // 界面态，也不刷新未变化的 tasks，避免勾选框/按钮瞬间灰化造成闪烁。
      if (!silent) {
        setDraftBusy(draftLock.current);
        setTasks((current) => [...current]);
      }
    }
  }

  async function addDrafts(items: DownloadDraft[]): Promise<string[]> {
    const ids: string[] = [];
    await draftTransaction((current, tasks) => {
      const next = [...current];
      for (const item of items) {
        const existing = next.find(
          (d) =>
            d.video.bvid === item.video.bvid && d.part.cid === item.part.cid
        );
        ids.push(existing?.id ?? item.id);
        if (!existing) next.push(item);
      }
      return { drafts: next, tasks };
    });
    return ids;
  }

  async function editDrafts(
    items: Array<Partial<DownloadDraft> & { id: string }>
  ): Promise<void> {
    await draftTransaction(
      (current, tasks) => ({
        drafts: current.map((d) => ({
          ...d,
          ...items.find((item) => item.id === d.id),
        })),
        tasks,
      }),
      { silent: true }
    );
  }

  async function removeDraft(id: string): Promise<void> {
    // 删除单卡是高频轻操作：静默写入只删除这张卡，不切换全局 draftBusy，
    // 避免整页按钮瞬间禁用/恢复造成的闪烁。
    await draftTransaction(
      (current, tasks) => ({
        drafts: current.filter((d) => d.id !== id),
        tasks,
      }),
      { silent: true }
    );
  }

  async function startDrafts(
    ids: string[],
    signal?: AbortSignal
  ): Promise<{ started: number; errors: Record<string, string> }> {
    if (
      draftLock.current ||
      batching.current ||
      !historyLoaded ||
      !options.workspaceRoot
    )
      throw new Error('任务尚未准备完成');
    draftStarting.current = true;
    draftLock.current = true;
    setDraftBusy(true);
    const selected = draftsRef.current.filter((d) => ids.includes(d.id));
    const created: DownloadTask[] = [];
    const errors: Record<string, string> = {};
    try {
      for (const draft of selected) {
        if (signal?.aborted) break;
        try {
          const invalid = draftError(draft);
          if (invalid) throw new Error(invalid);
          const input = await prepareDraftInput(draft, signal);
          if (signal?.aborted) break;
          created.push({
            ...(await createDownloadTask(input, options.workspaceRoot)),
            id: draft.id,
            draft,
          });
        } catch (error) {
          errors[draft.id] = getTaskError(error);
          if (isMetadataBlockedError(error) || signal?.aborted) break;
        }
      }
      if (created.length) {
        const save = persistenceQueue.current
          .catch(() => undefined)
          .then(async () => {
            const remaining = draftsRef.current.filter(
              (d) => !created.some((t) => t.id === d.id)
            );
            const next = [...created].reverse().concat(tasksRef.current);
            await saveDownloadTasks(next, remaining);
            draftsRef.current = remaining;
            setDrafts(remaining);
            setTasks((current) => [...created].reverse().concat(current));
            setPersistenceError(null);
          });
        persistenceQueue.current = save;
        await save;
      }
      return { started: created.length, errors };
    } finally {
      draftStarting.current = false;
      draftLock.current = false;
      setDraftBusy(false);
      setTasks((current) => [...current]);
    }
  }

  async function withdraw(taskId: string): Promise<void> {
    await draftTransaction(async (current, tasks) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || runningTaskId.current === taskId)
        throw new Error('该任务已经开始，无法撤回');
      await validateTaskWithdrawal(task, current);
      return {
        drafts: [...current, task.draft!],
        tasks: tasks.filter((t) => t.id !== taskId),
      };
    });
  }

  return {
    drafts,
    draftBusy,
    historyLoaded,
    historyError,
    retryHistory: () => setHistoryAttempt((attempt) => attempt + 1),
    persistenceError,
    addDrafts,
    editDrafts,
    removeDraft,
    startDrafts,
    withdraw,
    tasks,
    enqueue,
    enqueueBatch,
    pause,
    resume,
    retry,
    remove,
    clearCompleted,
  };
}
