/**
 * TaskRow —— 下载任务列表中的单行（封面、轨道摘要、进度条、状态操作按钮）。
 * 服务范围：TaskCenter 容器的“进行中/已完成/失败”列表。
 * 纯展示+回调：任务操作全部来自 useDownloadTasks（经 App/TaskCenter 透传）。
 */
import {
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { openBilibiliVideo, openDirectory } from '../../../platform/shell';
import type {
  DownloadTask,
  DownloadTaskStatus,
} from '../../../services/tasks/downloadTasks';
import { formatBytes } from '../../utils/format';
import { isMediaOutput } from '../../../services/export/exportPlanner';
import {
  getProgressPercent,
  getProgressText,
  statusLabels,
} from '../../utils/taskPresentation';
import { TaskStatusIcon } from './TaskStatusIcon';
import { CoverImage } from '../common/CoverImage';
import { Popconfirm } from '../common/Popconfirm';

export function TaskRow({
  task,
  draftBusy,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onWithdraw,
  onError,
}: {
  task: DownloadTask;
  draftBusy: boolean;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onRemove: (taskId: string) => void;
  onWithdraw: (id: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  async function handleOpenDirectory(path: string): Promise<void> {
    try {
      await openDirectory(path);
    } catch (error) {
      onError(error instanceof Error ? error.message : '无法打开任务输出目录');
    }
  }

  async function handleOpenSource(url: string): Promise<void> {
    try {
      await openBilibiliVideo(url);
    } catch (error) {
      onError(error instanceof Error ? error.message : '无法打开原视频');
    }
  }

  // 附带徽章：已完成按实际产物（降级未导出的不显示）；其他状态按冻结配方，
  // 未启动的草稿回退到草稿勾选。主产物为字幕时不重复显示字幕徽章。
  const hasCompanionSubtitle =
    isMediaOutput(task.outputKind) &&
    (task.status === 'completed'
      ? Boolean(task.result?.subtitlePath)
      : Boolean(task.recipe?.companionSubtitle ?? task.draft?.attachSubtitle));
  const hasCompanionDanmaku =
    isMediaOutput(task.outputKind) &&
    (task.status === 'completed'
      ? Boolean(task.result?.danmakuXmlPath || task.result?.danmakuAssPath)
      : Boolean(task.recipe?.companionDanmaku ?? task.draft?.attachDanmaku));
  // 暂停/继续会先回到排队态再重新启动：重启阶段（pending 且已执行过）按运行中呈现，
  // 状态图标、徽标与主操作按钮不来回切换，进度区也不塌陷，避免整卡像重新加载。
  const displayStatus: DownloadTaskStatus =
    task.status === 'pending' && task.executionStarted
      ? 'running'
      : task.status;
  const showProgress =
    displayStatus === 'running' || displayStatus === 'paused';
  const canWithdraw =
    task.status === 'pending' && Boolean(task.draft) && !task.executionStarted;

  return (
    <article className="task-row" key={task.id}>
      <div className={`task-status ${displayStatus}`}>
        <TaskStatusIcon status={displayStatus} />
      </div>
      <CoverImage className="task-cover" source={task.coverUrl} alt="" />
      <div className="task-main">
        <div className="task-title-row">
          <strong title={task.title}>{task.title}</strong>
          <span className="task-kind-badge">
            {task.scope === 'clip' ? '切片' : '完整'}
          </span>
          <span className="task-kind-badge media">
            {task.outputKind === 'video'
              ? '视频'
              : task.outputKind === 'audio'
              ? '音频'
              : task.outputKind === 'subtitle'
              ? '字幕'
              : '弹幕'}
          </span>
          {hasCompanionSubtitle && (
            <span
              className="task-kind-badge companion-subtitle"
              title={
                task.status === 'completed'
                  ? '已附带导出字幕（SRT）'
                  : '附带字幕（SRT）随主产物一起导出'
              }
            >
              字幕
            </span>
          )}
          {hasCompanionDanmaku && (
            <span
              className="task-kind-badge companion-danmaku"
              title={
                task.status === 'completed'
                  ? '已附带导出弹幕（XML + ASS）'
                  : '附带弹幕（XML + ASS）随主产物一起导出'
              }
            >
              弹幕
            </span>
          )}
          <span className={`status-badge ${displayStatus}`}>
            {statusLabels[displayStatus]}
          </span>
        </div>
        <p>
          {task.ownerName} · {task.bvid} · {task.partLabel}
        </p>
        <div className="task-meta">
          {task.qualityLabel && <span>{task.qualityLabel}</span>}
          {task.audioLabel && <span>{task.audioLabel}</span>}
          {task.subtitleLabel && <span>{task.subtitleLabel}</span>}
          <span>{task.rangeLabel}</span>
          <span>
            {task.outputKind === 'subtitle'
              ? '字幕文本'
              : task.outputKind === 'danmaku'
              ? '弹幕 XML + ASS'
              : `预计 ${formatBytes(task.estimatedBytes)}`}
          </span>
          <span>
            {task.outputKind === 'danmaku'
              ? `${task.outputFilename}（XML + ASS）`
              : `${task.outputFilename.replace(
                  /\.(mp4|m4a|flac|srt)$/i,
                  ''
                )}.${task.outputExtension}`}
          </span>
        </div>
        {showProgress && (
          <div className="task-progress">
            <div className="task-progress-bar">
              <span
                className={
                  getProgressPercent(task) === undefined
                    ? 'indeterminate'
                    : undefined
                }
                style={
                  getProgressPercent(task) === undefined
                    ? undefined
                    : {
                        width: `${getProgressPercent(task)}%`,
                      }
                }
              />
            </div>
            <small>{getProgressText(task)}</small>
          </div>
        )}
        {task.error && <p className="task-error">{task.error}</p>}
        {task.result && (
          <p className="task-output" title={task.result.outputPath}>
            {task.result.outputPath}
          </p>
        )}
        {task.result &&
          (task.result.subtitlePath ||
            task.result.danmakuXmlPath ||
            task.result.danmakuAssPath) && (
            <div className="task-companion-output">
              {task.result.subtitlePath && (
                <p
                  title={`附带字幕${
                    task.result.subtitleLabel
                      ? ` · ${task.result.subtitleLabel}`
                      : ''
                  }`}
                >
                  {task.result.subtitlePath}
                </p>
              )}
              {task.result.danmakuXmlPath &&
                task.result.danmakuXmlPath !== task.result.outputPath && (
                  <p title="弹幕 XML">{task.result.danmakuXmlPath}</p>
                )}
              {task.result.danmakuAssPath && (
                <p title="弹幕 ASS">{task.result.danmakuAssPath}</p>
              )}
            </div>
          )}
        {task.result?.companionWarnings?.map((warning) => (
          <p className="task-companion-warning" key={warning}>
            {warning}
          </p>
        ))}
      </div>
      {/* 按钮按固定顺序排列（打开原视频 / 打开成品目录 / 状态主操作 / 删除）；
          缺失的按钮不占位，整组保持紧凑右对齐。 */}
      <div className="task-actions">
        <button
          type="button"
          className="icon-button"
          aria-label="打开原视频"
          onClick={() => void handleOpenSource(task.sourceUrl)}
        >
          <ExternalLink size={17} />
        </button>
        {displayStatus === 'completed' && (
          <button
            type="button"
            className="icon-button"
            aria-label="打开所在目录"
            onClick={() => void handleOpenDirectory(task.outputDirectory)}
          >
            <FolderOpen size={17} />
          </button>
        )}
        {canWithdraw ? (
          <button
            type="button"
            className="icon-button"
            aria-label="撤回待下载"
            disabled={draftBusy}
            onClick={() =>
              void onWithdraw(task.id).catch((e) => onError(e.message))
            }
          >
            <RotateCcw size={17} />
          </button>
        ) : displayStatus === 'running' ? (
          <button
            type="button"
            className="icon-button"
            aria-label="暂停下载"
            onClick={() => onPause(task.id)}
          >
            <Pause size={17} />
          </button>
        ) : displayStatus === 'paused' ? (
          <button
            type="button"
            className="icon-button"
            aria-label="继续下载"
            onClick={() => onResume(task.id)}
          >
            <Play size={17} />
          </button>
        ) : displayStatus === 'failed' ? (
          <button
            type="button"
            className="icon-button"
            aria-label="重试任务"
            onClick={() => onRetry(task.id)}
          >
            <RotateCcw size={17} />
          </button>
        ) : null}
        {displayStatus === 'completed' ? (
          <button
            type="button"
            className="icon-button danger"
            aria-label="删除记录"
            onClick={() => onRemove(task.id)}
          >
            <Trash2 size={17} />
          </button>
        ) : displayStatus === 'pending' ? (
          // 未开始的待下载任务没有临时数据，直接删除无需确认。
          <button
            type="button"
            className="icon-button danger"
            aria-label="取消并删除"
            onClick={() => onRemove(task.id)}
          >
            <Trash2 size={17} />
          </button>
        ) : (
          <Popconfirm
            title="取消并删除该任务？"
            content="已下载的临时数据将被永久删除，无法继续。"
            okText="删除"
            onConfirm={() => onRemove(task.id)}
          >
            <button
              type="button"
              className="icon-button danger"
              aria-label="取消并删除"
            >
              <Trash2 size={17} />
            </button>
          </Popconfirm>
        )}
      </div>
    </article>
  );
}
