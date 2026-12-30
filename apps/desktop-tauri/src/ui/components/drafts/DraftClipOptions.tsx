/**
 * DraftClipOptions —— 草稿卡片的切片起止时间行。
 * 服务范围：components/drafts/DraftCard 容器（仅 draft.scope === 'clip' 时挂载）。
 * 视频按当前视频轨道的 sidx 关键帧选择（Select searchable 过滤）；
 * 音频/字幕/弹幕按秒数自由输入（ClockInput，超出分 P 时长自动纠正）。
 */
import type { DownloadDraft } from '../../../services/tasks/downloadDrafts';
import type { ClipBoundaryOptions } from '../../../services/media/sidx';
import { formatClock } from '../../utils/format';
import { Button } from '../common/Button';
import { Select } from '../common/Select';
import { Tooltip } from '../common/Tooltip';
import { ClockInput } from '../inputs/ClockInput';

export function DraftClipOptions({
  draft,
  loading,
  boundaries,
  onEdit,
}: {
  draft: DownloadDraft;
  loading: boolean;
  /** 视频切片的 sidx 边界；未加载关键帧前起止下拉禁用。 */
  boundaries: ClipBoundaryOptions | undefined;
  onEdit: (patch: Partial<DownloadDraft>) => Promise<void>;
}) {
  return (
    <fieldset className="clip-options" disabled={loading}>
      {draft.outputKind === 'video' ? (
        <>
          <label>
            <span className="draft-option-label">起点</span>
            <Select
              searchable
              size="sm"
              value={draft.start}
              disabled={!boundaries}
              placeholder="选择关键帧"
              searchPlaceholder="搜索"
              emptyText="无匹配关键帧"
              options={
                boundaries?.startTimes.map((t) => ({
                  value: String(t),
                  label: formatClock(t),
                })) ?? []
              }
              onChange={(v) => void onEdit({ start: v })}
            />
          </label>
          <label>
            <span className="draft-option-label">终点</span>
            <Select
              searchable
              size="sm"
              value={draft.end}
              disabled={!boundaries}
              placeholder="选择关键帧"
              searchPlaceholder="搜索"
              emptyText="无匹配关键帧"
              options={
                boundaries?.endTimes
                  .filter((t) => !draft.start || t > Number(draft.start))
                  .map((t) => ({
                    value: String(t),
                    label: formatClock(t),
                  })) ?? []
              }
              onChange={(v) => void onEdit({ end: v })}
            />
          </label>
          <Tooltip content="选中整个视频的时长（按关键帧边界）">
            <Button
              variant="text"
              disabled={!boundaries}
              onClick={() => {
                if (!boundaries) return;
                void onEdit({
                  start: String(boundaries.startTimes[0]),
                  end: String(
                    boundaries.endTimes[boundaries.endTimes.length - 1]
                  ),
                });
              }}
            >
              完整时长
            </Button>
          </Tooltip>
        </>
      ) : (
        <>
          <label>
            <span className="draft-option-label">起点</span>
            <ClockInput
              value={draft.start}
              maxSeconds={draft.part.durationSeconds}
              onChange={(v) => void onEdit({ start: v })}
            />
          </label>
          <label>
            <span className="draft-option-label">终点</span>
            <ClockInput
              value={draft.end}
              maxSeconds={draft.part.durationSeconds}
              onChange={(v) => void onEdit({ end: v })}
            />
          </label>
          <Tooltip content="选中整个视频的时长">
            <Button
              variant="text"
              onClick={() =>
                void onEdit({
                  start: '0',
                  end: String(draft.part.durationSeconds),
                })
              }
            >
              完整时长
            </Button>
          </Tooltip>
        </>
      )}
    </fieldset>
  );
}
