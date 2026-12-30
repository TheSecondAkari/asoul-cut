/**
 * DraftSection —— 任务页“待下载”分区：全选栏、草稿卡片列表与批量开始。
 * 服务范围：TaskCenter 容器（filter === 'draft' 时挂载）。
 * 勾选集合、开始校验与错误状态由容器持有，本组件只做渲染与事件转发。
 */
import { Clock3 } from 'lucide-react';
import {
  draftError,
  type DownloadDraft,
} from '../../../services/tasks/downloadDrafts';
import { Button } from '../common/Button';
import { DraftCard } from '../drafts/DraftCard';

export function DraftSection({
  shownDrafts,
  selectedDrafts,
  selected,
  draftBusy,
  startingIds,
  removingIds,
  identityVersion,
  startErrors,
  onToggleAll,
  onToggleOne,
  onStart,
  onStopStart,
  onEditDraft,
  onRemoveDraft,
  onError,
}: {
  /** 经搜索过滤后的草稿。 */
  shownDrafts: DownloadDraft[];
  /** 当前勾选的草稿（含搜索不可见的勾选项，用于已选计数）。 */
  selectedDrafts: DownloadDraft[];
  selected: Set<string>;
  draftBusy: boolean;
  /** 本次批量开始实际触发的草稿，仅这些卡片显示 loading。 */
  startingIds: Set<string>;
  /** 正在删除的草稿；只锁对应卡片，不驱动全局 busy。 */
  removingIds: Set<string>;
  identityVersion: number;
  /** 批量开始后每张卡片的失败原因（键为草稿 id）。 */
  startErrors: Record<string, string>;
  onToggleAll: (checked: boolean, visibleDrafts: DownloadDraft[]) => void;
  onToggleOne: (id: string) => void;
  onStart: (ids: string[]) => void;
  /** 批量校验进行中时中止后续项目，已开始的校验/任务不受影响。 */
  onStopStart: () => void;
  onEditDraft: (item: Partial<DownloadDraft> & { id: string }) => Promise<void>;
  onRemoveDraft: (id: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  return (
    <>
      <div className="selection-bar">
        <label>
          <input
            type="checkbox"
            disabled={draftBusy}
            ref={(node) => {
              if (node)
                node.indeterminate =
                  shownDrafts.some((d) => selected.has(d.id)) &&
                  !shownDrafts.every((d) => selected.has(d.id));
            }}
            checked={
              shownDrafts.length > 0 &&
              shownDrafts.every((d) => selected.has(d.id))
            }
            onChange={(e) => onToggleAll(e.target.checked, shownDrafts)}
          />{' '}
          全选
        </label>
        <span>已选 {selectedDrafts.length} 项</span>
        <div className="selection-actions">
          <Button
            variant={draftBusy ? 'text' : 'primary'}
            disabled={!draftBusy && !selectedDrafts.length}
            onClick={() =>
              draftBusy
                ? onStopStart()
                : onStart(selectedDrafts.map((d) => d.id))
            }
          >
            {draftBusy
              ? '停止校验后续项目'
              : `下载所选 · ${
                  selectedDrafts.filter((d) => !draftError(d)).length
                }`}
          </Button>
        </div>
      </div>
      {shownDrafts.length ? (
        <div className="draft-list">
          {shownDrafts.map((draft) => (
            <DraftCard
              key={draft.id}
              draft={draft}
              selected={selected.has(draft.id)}
              disabled={draftBusy}
              starting={startingIds.has(draft.id)}
              removing={removingIds.has(draft.id)}
              identityVersion={identityVersion}
              startError={startErrors[draft.id]}
              onSelect={() => onToggleOne(draft.id)}
              onEdit={async (item) => {
                await onEditDraft(item);
              }}
              onStart={() => onStart([draft.id])}
              onRemove={() =>
                void onRemoveDraft(draft.id).catch((e) => onError(e.message))
              }
            />
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <Clock3 size={30} />
          <p>添加一个视频，准备下一份收藏。</p>
        </div>
      )}
      {selectedDrafts.some((d) => draftError(d)) && (
        <p className="draft-error">
          {selectedDrafts.filter((d) => draftError(d)).length}{' '}
          个所选项目需调整，将保留在待下载。
        </p>
      )}
    </>
  );
}
