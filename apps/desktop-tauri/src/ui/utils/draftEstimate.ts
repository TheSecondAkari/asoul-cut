/**
 * 草稿预估体积计算。
 * 服务范围：DraftCard 卡片上的“约 xx MB”展示（draft-size）。
 */
import { getMediaTrackKey } from '../../services/bilibili/bilibili';
import {
  hasNoAudio,
  type DownloadDraft,
} from '../../services/tasks/downloadDrafts';
import { isMediaOutput } from '../../services/export/exportPlanner';

/**
 * 按所选轨道码率与时长估算产物字节数：（视频码率 + 音频码率）× 时长 / 8。
 * 字幕/弹幕任务、无匹配轨道或时长为 0 时返回 0（展示层转为“大小未知”）。
 */
export function draftEstimate(draft: DownloadDraft): number {
  const duration =
    draft.scope === 'full'
      ? draft.part.durationSeconds
      : Number(draft.end) - Number(draft.start);
  const video =
    draft.outputKind === 'video'
      ? draft.catalog.qualities.find((q) => q.key === draft.qualityKey)?.video
          .bandwidth ?? 0
      : 0;
  const audio =
    isMediaOutput(draft.outputKind) && !hasNoAudio(draft)
      ? draft.catalog.audioTracks.find(
          (a) => getMediaTrackKey({ ...a, urls: [] }) === draft.audioKey
        )?.bandwidth ?? 0
      : 0;
  return duration > 0 ? ((video + audio) * duration) / 8 : 0;
}
