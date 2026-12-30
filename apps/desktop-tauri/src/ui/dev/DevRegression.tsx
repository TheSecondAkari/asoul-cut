/**
 * DevRegression —— DEV-only 开发回归面板容器（仅 App 中 import.meta.env.DEV 门控引用）。
 * 职责：回归输出目录、样本 BV 与勾选状态、单用例执行、批量串行编排（软停/急停代际）、
 * 回归任务与产物清理。用例定义见 regressionCases，建任务见 regressionPlan，
 * 行渲染见 RegressionCaseRow；全部用例复用正式解析与任务队列。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleStop,
  FlaskConical,
  LoaderCircle,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import {
  chooseDirectory,
  getErrorMessage,
} from '../../services/settings/directoryBrowser';
import type {
  DownloadTask,
  DownloadTaskInput,
} from '../../services/tasks/downloadTasks';
import { Button } from '../components/common/Button';
import { Input } from '../components/common/Input';
import { RegressionCaseRow } from './RegressionCaseRow';
import {
  defaultBvids,
  regressionCases,
  sampleFieldLabels,
  sampleKeys,
  sectionOrder,
  sectionTitles,
  type CaseDef,
  type CaseRuntime,
  type SampleKey,
} from './regressionCases';
import {
  buildTaskInput,
  ensureDefaultDevregDirectory,
  isSkippableFailure,
  resolveInitialDevregDirectory,
  DEVREG_DIRECTORY_KEY,
} from './regressionPlan';
import {
  canRemoveRegressionOutput,
  getRegressionCaseId,
  waitBatchInterval,
} from './regressionRuntime';
import {
  cleanupButtonStyle,
  confirmationStyle,
  listStyle,
  pageStyle,
  samplesRowStyle,
  sectionHeaderFirstStyle,
  sectionHeaderStyle,
  stopButtonStyle,
  toolbarStyle,
} from './regressionStyles';

export function DevRegression({
  tasks,
  onEnqueue,
  onRemoveTask,
  onBatchRunningChange,
}: {
  tasks: DownloadTask[];
  onEnqueue: (
    input: DownloadTaskInput,
    signal?: AbortSignal
  ) => Promise<DownloadTask>;
  onRemoveTask: (
    taskId: string,
    options: { removeOutput: boolean }
  ) => Promise<string | null>;
  onBatchRunningChange?: (running: boolean) => void;
}) {
  const [bvids, setBvids] = useState<Record<SampleKey, string>>(defaultBvids);
  const [outputDirectory, setOutputDirectory] = useState<string | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      regressionCases.map((def) => [def.id, def.group === 'light'])
    )
  );
  const [runtime, setRuntime] = useState<Record<string, CaseRuntime>>({});
  const [busy, setBusy] = useState(false);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [cleanupConfirmationOpen, setCleanupConfirmationOpen] = useState(false);
  // 批量循环（含 1s 间隔）存活期间为 true：锁定执行类操作并由 App 锁定导航。
  const [batchRunning, setBatchRunning] = useState(false);
  const stampRef = useRef('');
  const resolveControllerRef = useRef<AbortController | null>(null);
  // 批量"停止（软停）/清理（急停）"代际：自增后正在解析的用例放弃入队、
  // 批量循环在下一个检查点退出。
  const batchGenerationRef = useRef(0);
  // 代际作废时的说明文案：行级短文案 + 批量通知长文案。
  const batchStopNoticeRef = useRef<{
    row: string;
    notice: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void resolveInitialDevregDirectory()
      .then((directory) => {
        if (active) setOutputDirectory(directory);
      })
      .catch((error) => {
        if (active) setDirectoryError(getErrorMessage(error));
      });
    return () => {
      active = false;
      batchGenerationRef.current += 1;
      resolveControllerRef.current?.abort();
    };
  }, []);

  const operationLocked = busy || batchRunning || cleaning;

  useEffect(() => {
    onBatchRunningChange?.(operationLocked);
    return () => onBatchRunningChange?.(false);
  }, [operationLocked, onBatchRunningChange]);

  const regressionTasks = useMemo(
    () => tasks.filter((task) => getRegressionCaseId(task) !== null),
    [tasks]
  );

  const latestTaskByCase = useMemo(() => {
    const map = new Map<string, DownloadTask>();
    for (const task of regressionTasks) {
      const caseId = getRegressionCaseId(task);
      if (!caseId || map.has(caseId)) continue;
      map.set(caseId, task);
    }
    return map;
  }, [regressionTasks]);

  const taskById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks]
  );

  /** 同一轮批量复用 HHMMSS 时间戳，避免与上一轮已完成产物同名触发覆盖预检。 */
  function ensureStamp(): string {
    if (!stampRef.current) {
      const now = new Date();
      stampRef.current = [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map((value) => String(value).padStart(2, '0'))
        .join('');
    }
    return stampRef.current;
  }

  /** 单用例执行：解析配置 -> 代际校验 -> 入队；解析失败按跳过/错误分类。 */
  async function executeCase(def: CaseDef): Promise<void> {
    if (!outputDirectory || cleaning) return;
    const generation = batchGenerationRef.current;
    const controller = new AbortController();
    resolveControllerRef.current = controller;
    setBusy(true);
    setRuntime((current) => ({
      ...current,
      [def.id]: { phase: 'preparing' },
    }));
    try {
      const input = await buildTaskInput(
        def,
        bvids,
        outputDirectory,
        ensureStamp(),
        controller.signal
      );
      // 解析配置期间批量被停止/清理：放弃入队，避免成为漏网任务。
      if (batchGenerationRef.current !== generation) {
        setRuntime((current) => ({
          ...current,
          [def.id]: {
            phase: 'cancelled',
            message:
              batchStopNoticeRef.current?.row ?? '已取消：停止后不再入队',
          },
        }));
        return;
      }
      const task = await onEnqueue(input, controller.signal);
      setRuntime((current) => ({
        ...current,
        [def.id]: { phase: 'queued', taskId: task.id },
      }));
    } catch (error) {
      if (
        controller.signal.aborted ||
        batchGenerationRef.current !== generation
      ) {
        setRuntime((current) => ({
          ...current,
          [def.id]: {
            phase: 'cancelled',
            message:
              batchStopNoticeRef.current?.row ?? '已取消：离开页面后不再入队',
          },
        }));
        return;
      }
      const message = getErrorMessage(error);
      const skipped = isSkippableFailure(message);
      setRuntime((current) => ({
        ...current,
        [def.id]: skipped
          ? { phase: 'skipped', message }
          : { phase: 'error', message },
      }));
    } finally {
      if (resolveControllerRef.current === controller) {
        resolveControllerRef.current = null;
        setBusy(false);
      }
    }
  }

  // 软停止（停止按钮）与急停（清理按钮）共用代际机制，区别只在文案；
  // 已入队任务是否 abort、产物是否删除由调用方决定。
  function requestBatchStop(notice: { row: string; notice: string }): void {
    batchGenerationRef.current += 1;
    batchStopNoticeRef.current = notice;
  }

  // 独立函数读取，避免调用方先把 ref 置 null 后被 TS 控制流窄化。
  function readStopNotice(): string | null {
    return batchStopNoticeRef.current?.notice ?? null;
  }

  function handleStopBatch(): void {
    requestBatchStop({
      row: '已取消：停止后不再入队',
      notice:
        '已停止：后续用例不再入队；已入队任务继续执行，可点「清理回归任务与产物」取消并删除其产物',
    });
    resolveControllerRef.current?.abort();
  }

  /** 批量串行：每条间隔 1 秒；任一代际变化立即在检查点退出。 */
  async function executeBatch(defs: CaseDef[]): Promise<void> {
    if (operationLocked || !outputDirectory) return;
    const generation = batchGenerationRef.current;
    batchStopNoticeRef.current = null;
    // 新一轮批量使用新的时间戳，避免与上一轮已完成产物同名触发覆盖预检。
    stampRef.current = '';
    setBatchNotice(null);
    setCleanupError(null);
    setBatchRunning(true);
    try {
      for (let index = 0; index < defs.length; index += 1) {
        if (batchGenerationRef.current !== generation) break;
        await executeCase(defs[index]);
        if (batchGenerationRef.current !== generation) break;
        if (index < defs.length - 1) {
          setBatchNotice(
            `已执行 ${index + 1}/${defs.length}，间隔 1 秒后继续下一条…`
          );
          await waitBatchInterval(generation, batchGenerationRef);
        }
      }
      setBatchNotice(
        batchGenerationRef.current !== generation
          ? readStopNotice() ?? '已停止'
          : null
      );
    } finally {
      setBatchRunning(false);
    }
  }

  async function handleChooseDirectory(): Promise<void> {
    const directory = await chooseDirectory();
    if (!directory) return;
    window.localStorage.setItem(DEVREG_DIRECTORY_KEY, directory.path);
    setOutputDirectory(directory.path);
    setDirectoryError(null);
  }

  async function handleResetDirectory(): Promise<void> {
    try {
      window.localStorage.removeItem(DEVREG_DIRECTORY_KEY);
      const directory = await ensureDefaultDevregDirectory();
      setOutputDirectory(directory);
      setDirectoryError(null);
    } catch (error) {
      setDirectoryError(getErrorMessage(error));
    }
  }

  /** 急停清理：先提升代际停止入队并 abort 解析，再逐条移除回归任务及其产物。 */
  async function handleCleanup(): Promise<void> {
    if (cleaning) return;
    setCleanupConfirmationOpen(false);
    setCleaning(true);
    setCleanupError(null);
    // 急停：提升代际停止入队（行级与批量通知使用清理文案），再 abort 并清产物。
    requestBatchStop({
      row: '已取消：清理后不再入队',
      notice: '已停止：清理回归任务与产物后不再继续入队',
    });
    resolveControllerRef.current?.abort();
    try {
      const failures: string[] = [];
      for (const task of regressionTasks) {
        if (task.result?.outputPath && !canRemoveRegressionOutput(task)) {
          failures.push(
            `任务 ${task.id} 的成品路径未通过回归清理校验，已保留记录和文件`
          );
          continue;
        }
        const warning = await onRemoveTask(task.id, { removeOutput: true });
        if (warning) failures.push(warning);
      }
      setRuntime({});
      if (failures.length) setCleanupError(failures.join('；'));
    } finally {
      setCleaning(false);
    }
  }

  const checkedDefs = regressionCases.filter((def) => checked[def.id]);
  const regressionTaskCount = regressionTasks.length;

  return (
    <div className="view-stack" style={pageStyle}>
      <section className="surface">
        <div className="section-heading">
          <div>
            <h2>开发回归</h2>
            <p>
              仅开发构建可见 · 全部用例复用正式解析与任务队列 · 媒体用 DEV 内置 ffprobe
              时长校验 · 批量串行，每条间隔 1 秒
            </p>
          </div>
          <FlaskConical size={18} aria-hidden="true" />
        </div>

        <div className="settings-row">
          <div>
            <strong>回归输出目录（默认位于项目 .tmp/dev-test）</strong>
            <p className="settings-path" title={outputDirectory ?? undefined}>
              {outputDirectory ?? '正在初始化回归目录…'}
            </p>
          </div>
          <div className="settings-actions">
            <Button
              disabled={operationLocked}
              onClick={() => void handleChooseDirectory()}
            >
              选择目录
            </Button>
            <Button
              disabled={operationLocked}
              onClick={() => void handleResetDirectory()}
            >
              恢复默认
            </Button>
          </div>
        </div>

        <div style={samplesRowStyle}>
          {sampleKeys.map((key) => (
            <label className="field" style={{ flex: '1 1 220px' }} key={key}>
              <span>{sampleFieldLabels[key]}</span>
              <Input
                aria-label={sampleFieldLabels[key]}
                value={bvids[key]}
                disabled={operationLocked}
                onChange={(event) =>
                  setBvids((current) => ({
                    ...current,
                    [key]: event.target.value,
                  }))
                }
              />
            </label>
          ))}
        </div>

        <div style={toolbarStyle}>
          <Button
            disabled={
              operationLocked || !outputDirectory || !checkedDefs.length
            }
            onClick={() => void executeBatch(checkedDefs)}
          >
            执行勾选用例（{checkedDefs.length}）
          </Button>
          <Button
            variant="primary"
            disabled={operationLocked || !outputDirectory}
            onClick={() => void executeBatch(regressionCases)}
          >
            执行全部用例
          </Button>
          <Button
            style={stopButtonStyle}
            disabled={!batchRunning}
            title="停止继续入队；已入队任务会继续执行，可用清理按钮取消并删除产物"
            icon={<CircleStop size={16} />}
            onClick={handleStopBatch}
          >
            停止批量执行
          </Button>
          <Button
            disabled={operationLocked}
            onClick={() =>
              setChecked(
                Object.fromEntries(
                  regressionCases.map((def) => [def.id, def.group === 'light'])
                )
              )
            }
          >
            勾选轻量组
          </Button>
          <Button
            disabled={operationLocked}
            onClick={() =>
              setChecked(
                Object.fromEntries(regressionCases.map((def) => [def.id, true]))
              )
            }
          >
            全选
          </Button>
          <Button
            style={cleanupButtonStyle}
            disabled={
              cleaning || (!regressionTaskCount && !busy && !batchRunning)
            }
            icon={<Trash2 size={16} />}
            onClick={() => setCleanupConfirmationOpen(true)}
          >
            清理回归任务与产物（{regressionTaskCount}）
          </Button>
        </div>
        {cleanupConfirmationOpen && (
          <div style={confirmationStyle} role="alert">
            <TriangleAlert size={18} />
            <span style={{ flex: '1 1 auto', minWidth: 0, fontSize: 13 }}>
              确认停止回归、删除全部回归任务及其产物？此操作不可撤销。
            </span>
            <Button
              style={{ height: 34, padding: '0 12px' }}
              onClick={() => setCleanupConfirmationOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              style={{ height: 34, minWidth: 'auto', padding: '0 12px' }}
              onClick={() => void handleCleanup()}
            >
              确认清理
            </Button>
          </div>
        )}
        {(batchRunning || batchNotice) && (
          <div
            className="error-state"
            role="status"
            style={{
              color: batchRunning ? '#1f6f5b' : '#8a5a17',
              background: batchRunning ? undefined : '#faf3e2',
            }}
          >
            {batchRunning ? (
              <LoaderCircle className="spin" size={15} />
            ) : (
              <CircleStop size={15} />
            )}
            {batchRunning
              ? batchNotice ?? '批量执行中…执行期间请勿离开本页'
              : batchNotice}
          </div>
        )}
        {directoryError && (
          <div className="error-state" role="alert">
            回归目录初始化失败：{directoryError}
          </div>
        )}
        {cleanupError && (
          <div className="error-state" role="alert">
            部分产物清理失败：{cleanupError}
          </div>
        )}
      </section>

      <section className="surface">
        <div className="section-heading compact">
          <div>
            <h2>用例列表（{regressionCases.length} 条）</h2>
            <p>任务串行执行，失败可用任务中心的重试按钮验证断点续传</p>
          </div>
        </div>
        <div style={listStyle}>
          {sectionOrder.map((section, sectionIndex) => (
            <div key={section}>
              <div
                style={
                  sectionIndex === 0
                    ? sectionHeaderFirstStyle
                    : sectionHeaderStyle
                }
              >
                {sectionTitles[section]}
              </div>
              {regressionCases
                .filter((def) => def.section === section)
                .map((def) => {
                  const state = runtime[def.id];
                  return (
                    <RegressionCaseRow
                      key={def.id}
                      def={def}
                      checked={Boolean(checked[def.id])}
                      disabled={operationLocked || !outputDirectory}
                      state={state}
                      task={
                        state?.phase === 'queued'
                          ? taskById.get(state.taskId)
                          : latestTaskByCase.get(def.id)
                      }
                      onToggle={(value) =>
                        setChecked((current) => ({
                          ...current,
                          [def.id]: value,
                        }))
                      }
                      onExecute={() => void executeCase(def)}
                    />
                  );
                })}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
