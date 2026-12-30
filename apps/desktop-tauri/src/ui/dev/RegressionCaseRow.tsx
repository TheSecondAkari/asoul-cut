/**
 * RegressionCaseRow —— DEV 回归面板用例列表中的单行。
 * 服务范围：dev/DevRegression；展示勾选框、轻量/大流量标签、当前执行状态与执行按钮。
 * 状态来源优先级：面板即时 runtime（preparing/queued/skipped/error/cancelled），
 * 否则回落到该用例最近一条持久化任务的状态。
 */
import type { ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { DownloadTask } from '../../services/tasks/downloadTasks';
import { Button } from '../components/common/Button';
import type { CaseDef, CaseRuntime } from './regressionCases';
import {
  metaDescStyle,
  metaStyle,
  metaTitleStyle,
  rowActionStyle,
  rowStyle,
  stateStyle,
  statusBaseStyle,
  statusColor,
  tagBaseStyle,
} from './regressionStyles';

export function RegressionCaseRow({
  def,
  checked,
  disabled,
  state,
  task,
  onToggle,
  onExecute,
}: {
  def: CaseDef;
  checked: boolean;
  /** 解析/批量/清理进行中或输出目录未就绪时禁用勾选与执行。 */
  disabled: boolean;
  state: CaseRuntime | undefined;
  /** 已解析出的展示任务（queued 按 runtime.taskId 取，否则取该用例最近任务）。 */
  task: DownloadTask | undefined;
  onToggle: (checked: boolean) => void;
  onExecute: () => void;
}) {
  function renderStatus() {
    const status = (phase: string, content: ReactNode) => (
      <span style={{ ...statusBaseStyle, color: statusColor[phase] }}>
        {content}
      </span>
    );
    if (state?.phase === 'preparing') {
      return status(
        'preparing',
        <>
          <LoaderCircle className="spin" size={14} />
          解析配置中…
        </>
      );
    }
    if (state?.phase === 'error') {
      return status('failed', `执行失败：${state.message}`);
    }
    if (state?.phase === 'cancelled') {
      return status('skipped', state.message);
    }
    if (state?.phase === 'skipped') {
      return status('skipped', `已跳过：${state.message}`);
    }
    if (!task) {
      return status(
        'idle',
        state?.phase === 'queued' ? '任务已清理' : '未执行'
      );
    }
    if (task.status === 'pending') {
      return status('queued', '排队中');
    }
    if (task.status === 'running') {
      return status(
        'running',
        <>
          <LoaderCircle className="spin" size={14} />
          {task.progress.message}
        </>
      );
    }
    if (task.status === 'completed') {
      return status(
        'completed',
        `✅ 完成${
          task.result?.outputPath
            ? ` · ${task.result.outputPath.split(/[\\/]/).pop()}`
            : ''
        }`
      );
    }
    if (task.status === 'paused') {
      return status('skipped', '已暂停');
    }
    return status('failed', `❌ ${task.error ?? '失败'}`);
  }

  return (
    <div style={rowStyle}>
      <label style={{ display: 'grid', placeItems: 'center' }}>
        <input
          type="checkbox"
          style={{ width: 16, height: 16, accentColor: '#1f6f5b' }}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
      </label>
      <div style={metaStyle}>
        <strong style={metaTitleStyle}>
          {def.label}
          <span
            style={{
              ...tagBaseStyle,
              color: def.group === 'heavy' ? '#8a5a17' : '#1f6f5b',
              background: def.group === 'heavy' ? '#f6ead2' : '#e1efe9',
            }}
          >
            {def.group === 'heavy' ? '大流量' : '轻量'}
          </span>
        </strong>
        <small style={metaDescStyle}>{def.desc}</small>
      </div>
      <div style={stateStyle}>{renderStatus()}</div>
      <Button
        style={rowActionStyle}
        disabled={disabled}
        onClick={onExecute}
      >
        执行
      </Button>
    </div>
  );
}
