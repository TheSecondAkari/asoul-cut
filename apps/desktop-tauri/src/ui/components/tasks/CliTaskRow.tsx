/**
 * CliTaskRow —— 无头 CLI 任务卡片在 GUI 任务中心的只读行。
 *
 * 与 GUI TaskRow 的刻意差异：
 * - 不渲染暂停/继续/重试（CLI 任务只能由命令行控制）；
 * - 终端图标：运行中悬停引导 Ctrl+C；已完成不再展示（任务已终结）；
 *   暂停/失败/中断/等待态悬停提示、点击复制 asoul-cut-cli 恢复命令并 toast 反馈；
 * - 目录图标只在完成后出现，打开成品目录；进行中的临时目录不开放（与 GUI 一致）；
 * - 删除走 CLI 卡片共用删除逻辑（活任务由 Rust 拒绝），成品默认保留；
 * - 指令行展示建卡时冻结的首次导出完整命令，所有状态统一可见、点击复制；
 * - 无封面/UP 主等 GUI-only 字段，布局复用 task-row 但去掉封面列。
 */
import { ExternalLink, FolderOpen, TerminalSquare, Trash2 } from 'lucide-react';
import { openBilibiliVideo } from '../../../platform/shell';
import { revealCliTaskOutputDirectory } from '../../../platform/cliTasks';
import {
  CliTaskLiveError,
  isCliTaskAlive,
  removeCliTaskCard,
  type CliTaskCard,
} from '../../../services/tasks/cliTaskCards';
import { formatBytes } from '../../utils/format';
import { copyTextToClipboard } from '../../utils/copyText';
import { toast } from '../../utils/toast';
import { TaskStatusIcon } from './TaskStatusIcon';
import { Tooltip } from '../common/Tooltip';
import { Popconfirm } from '../common/Popconfirm';

const kindLabels = {
  video: '视频',
  audio: '音频',
  subtitle: '字幕',
  danmaku: '弹幕',
} as const;

/** 运行中但心跳已陈旧：进程已死，展示为"已中断（可续传）"。 */
type DisplayStatus = CliTaskCard['status'] | 'stale';

export function CliTaskRow({
  card,
  onError,
  onRemoved,
}: {
  card: CliTaskCard;
  onError: (message: string) => void;
  onRemoved: (id: string) => void;
}) {
  const alive = isCliTaskAlive(card);
  const displayStatus: DisplayStatus =
    card.status === 'running' && !alive ? 'stale' : card.status;
  const badgeStatus = displayStatus === 'stale' ? 'paused' : displayStatus;
  const statusLabel =
    displayStatus === 'stale'
      ? '已中断'
      : {
          pending: '等待中',
          running: '运行中',
          paused: '已暂停',
          completed: '已完成',
          failed: '失败',
        }[card.status];

  const sourceUrl = /^BV[0-9A-Za-z]{10}$/.test(card.bvid)
    ? `https://www.bilibili.com/video/${card.bvid}${
        card.page > 1 ? `?p=${card.page}` : ''
      }`
    : null;

  const downloaded = card.progress.downloadedBytes;
  const total = card.progress.totalBytes;
  const percent =
    typeof downloaded === 'number' && typeof total === 'number' && total > 0
      ? Math.min(100, (downloaded / total) * 100)
      : undefined;
  const showProgress = card.status === 'running' || card.status === 'paused';

  /** 续传命令：单卡走 --resume；未开跑的批量占位卡引导整批续跑。 */
  const resumeCommand =
    card.status === 'pending' && card.batchId
      ? `asoul-cut-cli export --resume-batch ${card.batchId}`
      : `asoul-cut-cli export --resume ${card.id}`;

  async function handleOpenSource() {
    if (!sourceUrl) return;
    try {
      await openBilibiliVideo(sourceUrl);
    } catch (error) {
      onError(error instanceof Error ? error.message : '无法打开原视频');
    }
  }

  async function handleCopyResume() {
    try {
      await copyTextToClipboard(resumeCommand);
      toast.success('恢复命令复制成功');
    } catch (error) {
      onError(error instanceof Error ? error.message : '复制恢复命令失败');
    }
  }

  /** 卡片记录的首次导出完整命令：任意状态都可点击复制。 */
  async function handleCopyCommand() {
    if (!card.command) return;
    try {
      await copyTextToClipboard(card.command);
      toast.success('执行命令复制成功');
    } catch (error) {
      onError(error instanceof Error ? error.message : '复制执行命令失败');
    }
  }

  /**
   * 成品目录可能是 CLI --out 指定的任意目录：该目录在 CLI 进程只有会话级授权，
   * GUI 通用 open_directory 会判 PATH_DENIED。改走任务 id 溯源的 Rust 窄通道，
   * 由 Rust 从私有卡片取目录并直接调系统 Shell 展示。
   */
  async function handleOpenOutput() {
    try {
      await revealCliTaskOutputDirectory(card.id);
    } catch (error) {
      onError(error instanceof Error ? error.message : '无法打开输出目录');
    }
  }

  // 删除确认文案：暂停/中断任务会清掉续传断点，需要更强的提示；
  // 其他状态仅清理临时文件。Popconfirm 确认后调用。
  const removeTitle =
    card.status === 'paused' || displayStatus === 'stale'
      ? '删除该命令行任务？'
      : '删除该命令行任务记录？';
  const removeContent =
    card.status === 'paused' || displayStatus === 'stale'
      ? '续传断点与临时文件将被永久清除，成品文件保留。'
      : '临时文件将被清理，成品文件保留。';

  /** Popconfirm 确认后执行真正的删除；活任务由 Rust 侧拒绝（TASK_BUSY）。 */
  async function handleRemove() {
    try {
      await removeCliTaskCard(card.id, false);
      onRemoved(card.id);
    } catch (error) {
      if (error instanceof CliTaskLiveError) {
        onError('任务仍在运行：请先在命令行窗口按 Ctrl+C 停止，再删除。');
      } else {
        onError(error instanceof Error ? error.message : '删除命令行任务失败');
      }
    }
  }

  return (
    <article className="task-row cli-task-row" key={`cli-${card.id}`}>
      <div className={`task-status ${badgeStatus}`}>
        <TaskStatusIcon status={badgeStatus} />
      </div>
      <div className="task-main">
        <div className="task-title-row">
          <strong title={card.title}>{card.title}</strong>
          <span className="task-kind-badge cli-badge">命令行</span>
          {card.recipe && (
            <span className="task-kind-badge">
              {card.recipe.scope === 'clip' ? '切片' : '完整'}
            </span>
          )}
          {card.recipe && (
            <span className="task-kind-badge media">
              {kindLabels[card.recipe.outputKind]}
            </span>
          )}
          {card.recipe &&
            (card.recipe.outputKind === 'video' || card.recipe.outputKind === 'audio') &&
            (card.status === 'completed'
              ? card.result?.subtitlePath
              : card.recipe.companionSubtitle) && (
              <span
                className="task-kind-badge companion-subtitle"
                title={
                  card.status === 'completed'
                    ? '已附带导出字幕（SRT）'
                    : '附带字幕（SRT）随主产物一起导出'
                }
              >
                字幕
              </span>
            )}
          {card.recipe &&
            (card.recipe.outputKind === 'video' || card.recipe.outputKind === 'audio') &&
            (card.status === 'completed'
              ? card.result?.danmakuXmlPath || card.result?.danmakuAssPath
              : card.recipe.companionDanmaku) && (
              <span
                className="task-kind-badge companion-danmaku"
                title={
                  card.status === 'completed'
                    ? '已附带导出弹幕（XML + ASS）'
                    : '附带弹幕（XML + ASS）随主产物一起导出'
                }
              >
                弹幕
              </span>
            )}
          <span className={`status-badge ${badgeStatus}`}>{statusLabel}</span>
        </div>
        <p>
          {card.bvid} · P{card.page}
          {card.batchId ? ` · 命令行批次 ${card.batchId}` : ''}
        </p>
        {card.command && (
          // 建卡时冻结的首次导出命令，所有状态统一展示；超长省略，点击复制。
          <button
            type="button"
            className="task-command"
            title={`点击复制完整命令：${card.command}`}
            onClick={() => void handleCopyCommand()}
          >
            <span className="task-command-label">指令：</span>
            <code>{card.command}</code>
          </button>
        )}
        {/* 已完成且无大小数据时两个条件都不成立，整块不渲染，
            避免空 meta 带 margin-top 在指令行与成品路径间撑出空白。 */}
        {((typeof total === 'number' && total > 0) ||
          (card.progress.message && card.status !== 'completed')) && (
          <div className="task-meta">
            {typeof total === 'number' && total > 0 && (
              <span>
                预计 {formatBytes(total)}
                {typeof downloaded === 'number'
                  ? ` · 已下载 ${formatBytes(downloaded)}`
                  : ''}
              </span>
            )}
            {card.progress.message && card.status !== 'completed' && (
              <span>{card.progress.message}</span>
            )}
          </div>
        )}
        {showProgress && (
          <div className="task-progress">
            <div className="task-progress-bar">
              <span
                className={percent === undefined ? 'indeterminate' : undefined}
                style={
                  percent === undefined ? undefined : { width: `${percent}%` }
                }
              />
            </div>
            <small>
              {percent === undefined
                ? card.progress.message ?? '准备中'
                : `${percent.toFixed(1)}%${
                    card.progress.bytesPerSecond
                      ? ` · ${formatBytes(card.progress.bytesPerSecond)}/s`
                      : ''
                  }`}
            </small>
          </div>
        )}
        {card.error && <p className="task-error">{card.error}</p>}
        {card.result && (
          <p className="task-output" title={card.result.outputPath}>
            {card.result.outputPath}
          </p>
        )}
        {card.recipe?.outputKind === 'danmaku' && card.result?.danmakuAssPath && (
          <p className="task-companion-output" title="弹幕 ASS">
            {card.result.danmakuAssPath}
          </p>
        )}
      </div>
      {/* 与 GUI 行共用固定顺序（打开原视频 / 打开目录 / 终端状态 / 删除）；
          缺失的按钮不占位，整组保持紧凑右对齐。 */}
      <div className="task-actions">
        {sourceUrl && (
          <button
            type="button"
            className="icon-button"
            aria-label="打开原视频"
            onClick={() => void handleOpenSource()}
          >
            <ExternalLink size={17} />
          </button>
        )}
        {card.status === 'completed' && card.recipe && (
          <button
            type="button"
            className="icon-button"
            aria-label="打开成品所在目录"
            onClick={() => void handleOpenOutput()}
          >
            <FolderOpen size={17} />
          </button>
        )}
        {alive ? (
          // 运行中只展示静态终端图标；Ctrl+C 引导通过 Tooltip 说明状态。
          <Tooltip content="任务运行中：请在命令行窗口按 Ctrl+C 停止">
            <span
              className="icon-button is-static"
              aria-label="任务运行中：请在命令行窗口按 Ctrl+C 停止"
            >
              <TerminalSquare size={17} />
            </span>
          </Tooltip>
        ) : card.status === 'completed' ? null : (
          // 已完成任务已终结，不再展示终端图标；其余终态/等待态可复制恢复命令。
          <Tooltip
            content={
              card.status === 'pending' && card.batchId
                ? '点击复制整批恢复命令'
                : '点击复制恢复命令'
            }
          >
            <button
              type="button"
              className="icon-button"
              aria-label="复制恢复命令"
              onClick={() => void handleCopyResume()}
            >
              <TerminalSquare size={17} />
            </button>
          </Tooltip>
        )}
        {alive ? (
          // 活任务双端禁止删除：按钮禁用，外层 Tooltip 说明原因（disabled
          // 按钮自身不收鼠标事件，提示必须挂在外层触发器上）。
          <Tooltip content="任务运行中，无法删除（请先在命令行按 Ctrl+C）">
            <button
              type="button"
              className="icon-button danger"
              disabled
              aria-label="删除命令行任务记录"
            >
              <Trash2 size={17} />
            </button>
          </Tooltip>
        ) : (
          <Popconfirm
            title={removeTitle}
            content={removeContent}
            okText="删除"
            onConfirm={() => void handleRemove()}
          >
            <button
              type="button"
              className="icon-button danger"
              aria-label="删除命令行任务记录"
            >
              <Trash2 size={17} />
            </button>
          </Popconfirm>
        )}
      </div>
    </article>
  );
}
