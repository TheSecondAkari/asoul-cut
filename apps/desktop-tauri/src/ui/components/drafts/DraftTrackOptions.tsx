/**
 * DraftTrackOptions —— 草稿卡片的轨道选择行（模式/画质/编码/音轨/字幕 + 预估大小）。
 * 服务范围：components/drafts/DraftCard 容器；纯展示+回调，状态与持久化由容器持有。
 * 附加导出项（同时导出字幕/弹幕）收在行末“更多”图标的悬停浮层里，避免卡片纵向膨胀。
 */
import { useMemo, useRef } from 'react';
import { EllipsisVertical } from 'lucide-react';
import { getMediaTrackKey } from '../../../services/bilibili/bilibili';
import { describeAudioTrack } from '../../../services/tasks/downloadTasks';
import {
  hasNoAudio,
  NO_AUDIO_KEY,
  type DownloadDraft,
} from '../../../services/tasks/downloadDrafts';
import { pickCompanionSubtitle } from '../../../services/export/companionSubtitle';
import { isMediaOutput } from '../../../services/export/exportPlanner';
import type { SubtitleSourceKind } from '../../../services/bilibili/bilibili';
import { sizeLabel } from '../../utils/format';
import { draftEstimate } from '../../utils/draftEstimate';
import { Select, type SelectOption } from '../common/Select';
import { Popover } from '../common/Popover';

const subtitleKindLabels: Record<SubtitleSourceKind, string> = {
  user: '用户上传',
  'ai-transcribe': 'AI 转写',
  'ai-translate': 'AI 翻译',
  unknown: '字幕',
};

/** 同清晰度下切换画质 id 时的编码优先序（沿用全局偏好，其次同族优先）。 */
const CODEC_ORDERS: Record<string, string[]> = {
  h264: ['h264', 'hevc', 'av1'],
  hevc: ['hevc', 'h264', 'av1'],
  av1: ['av1', 'hevc', 'h264'],
};

const MODE_OPTIONS: SelectOption[] = (['full', 'clip'] as const).flatMap(
  (scope) =>
    (['video', 'audio', 'subtitle', 'danmaku'] as const).map((kind) => ({
      value: `${scope}:${kind}`,
      label: `${scope === 'full' ? '完整' : '切片'}${
        kind === 'video'
          ? '视频'
          : kind === 'audio'
          ? '音频'
          : kind === 'subtitle'
          ? '字幕'
          : '弹幕'
      }`,
    }))
);

export function DraftTrackOptions({
  draft,
  loading,
  onEdit,
  onRequestRefresh,
}: {
  draft: DownloadDraft;
  /** 正在后台校验轨道时禁用全部选择（避免编辑与刷新互相覆盖）。 */
  loading: boolean;
  onEdit: (patch: Partial<DownloadDraft>) => Promise<void>;
  /** 切换到字幕或切片视频后需要重新拉取轨道/关键帧时通知容器。 */
  onRequestRefresh: () => void;
}) {
  const quality = draft.catalog.qualities.find(
    (q) => q.key === draft.qualityKey
  );
  // 浮层内容容器：面板内的下拉菜单挂到这里，指针进入菜单不会关闭面板。
  const morePanelRef = useRef<HTMLDivElement>(null);
  const audio = draft.catalog.audioTracks.find(
    (a) => getMediaTrackKey({ ...a, urls: [] }) === draft.audioKey
  );
  const qualityIds = useMemo(
    () => [...new Set(draft.catalog.qualities.map((q) => q.id))],
    [draft.catalog.qualities]
  );

  const qualityOptions = useMemo<SelectOption[]>(
    () =>
      qualityIds.map((id) => ({
        value: String(id),
        label: draft.catalog.qualities.find((q) => q.id === id)!.label,
      })),
    [qualityIds, draft.catalog.qualities]
  );

  const trackOptions = useMemo<SelectOption[]>(
    () =>
      draft.catalog.qualities
        .filter((q) => q.id === quality?.id)
        .map((q) => ({
          value: q.key,
          label: `${q.video.codecFamily.toUpperCase()} · ${
            q.video.frameRate ?? '?'
          } FPS · ${Math.round(q.video.bandwidth / 1000)} kbps`,
        })),
    [draft.catalog.qualities, quality?.id]
  );

  const audioOptions = useMemo<SelectOption[]>(() => {
    const options = draft.catalog.audioTracks.map((a) => {
      const track = { ...a, urls: [] };
      return {
        value: getMediaTrackKey(track),
        label: describeAudioTrack(track),
      };
    });
    // 纯画面导出只对视频有意义；音频导出必须保留音轨。
    return draft.outputKind === 'video'
      ? [...options, { value: NO_AUDIO_KEY, label: '不要音频（纯画面）' }]
      : options;
  }, [draft.catalog.audioTracks, draft.outputKind]);

  const companionSubtitleOptions = useMemo<SelectOption[]>(
    () =>
      draft.catalog.subtitles.map((s) => ({
        value: s.id,
        label: `${s.label} · ${subtitleKindLabels[s.sourceKind]}`,
      })),
    [draft.catalog.subtitles]
  );
  const hasSubtitles = draft.catalog.subtitles.length > 0;
  const danmakuUnavailable = draft.catalog.danmakuCount === 0;
  const companionSubtitleSelected = draft.catalog.subtitles.some(
    (s) => s.id === draft.attachSubtitleId
  );

  return (
    <fieldset className="draft-options" disabled={loading}>
      <label>
        <span className="draft-option-label">模式</span>
        <Select
          size="sm"
          disabled={loading}
          value={`${draft.scope}:${draft.outputKind}`}
          options={MODE_OPTIONS}
          onChange={(nextValue) => {
            const [scope, outputKind] = nextValue.split(':') as [
              DownloadDraft['scope'],
              DownloadDraft['outputKind']
            ];
            void onEdit({
              scope,
              outputKind,
              start: '',
              end: '',
              // 离开视频模式后“不要音频”不再合法，交回未选状态让用户重选音轨。
              ...(outputKind !== 'video' && draft.audioKey === NO_AUDIO_KEY
                ? { audioKey: '' }
                : {}),
              ...(!isMediaOutput(outputKind)
                ? {
                    attachSubtitle: false,
                    attachSubtitleId: '',
                    attachDanmaku: false,
                  }
                : {}),
            }).then(() => {
              if (
                outputKind === 'subtitle' ||
                (scope === 'clip' && outputKind === 'video')
              )
                onRequestRefresh();
            });
          }}
        />
      </label>
      {draft.outputKind === 'video' && (
        <>
          <label>
            <span className="draft-option-label">画质</span>
            <Select
              size="sm"
              disabled={loading}
              value={quality ? String(quality.id) : ''}
              options={qualityOptions}
              placeholder="选择画质"
              onChange={(nextValue) => {
                const candidates = draft.catalog.qualities.filter(
                  (q) => q.id === Number(nextValue)
                );
                const preferred =
                  quality?.video.codecFamily ?? draft.preferences.videoCodec;
                const next =
                  candidates.find((q) => q.video.codecFamily === preferred) ??
                  [...candidates].sort(
                    (a, b) =>
                      CODEC_ORDERS[draft.preferences.videoCodec].indexOf(
                        a.video.codecFamily
                      ) -
                      CODEC_ORDERS[draft.preferences.videoCodec].indexOf(
                        b.video.codecFamily
                      )
                  )[0];
                void onEdit({
                  qualityKey: next?.key ?? '',
                  start: '',
                  end: '',
                });
              }}
            />
          </label>
          <label>
            <span className="draft-option-label">编码</span>
            <Select
              size="sm"
              disabled={loading}
              value={quality?.key ?? ''}
              options={trackOptions}
              placeholder="选择轨道"
              onChange={(nextValue) =>
                void onEdit({ qualityKey: nextValue, start: '', end: '' })
              }
            />
          </label>
        </>
      )}
      {isMediaOutput(draft.outputKind) && (
        <label>
          <span className="draft-option-label">音频</span>
          <Select
            size="sm"
            disabled={loading}
            value={audio || hasNoAudio(draft) ? draft.audioKey : ''}
            options={audioOptions}
            placeholder="选择音轨"
            onChange={(nextValue) => void onEdit({ audioKey: nextValue })}
          />
        </label>
      )}
      {draft.outputKind === 'subtitle' && (
        <label>
          <span className="draft-option-label">字幕</span>
          <Select
            size="sm"
            disabled={loading}
            value={draft.subtitleId}
            placeholder="选择字幕语言"
            options={draft.catalog.subtitles.map((s) => ({
              value: s.id,
              label: s.label,
            }))}
            onChange={(nextValue) => void onEdit({ subtitleId: nextValue })}
          />
        </label>
      )}
      {draft.outputKind === 'danmaku' && (
        <span className="draft-companion-hint">
          XML + ASS{danmakuUnavailable ? ' · 该视频暂无弹幕' : ''}
        </span>
      )}
      {isMediaOutput(draft.outputKind) && (
        <Popover
          trigger="hover"
          placement="bottom"
          offset={8}
          disabled={loading}
          popupClassName="draft-more-popup"
          content={
            <div className="draft-more" ref={morePanelRef}>
              <div className="draft-companion-row">
                <label>
                  <input
                    type="checkbox"
                    checked={draft.attachSubtitle}
                    disabled={!hasSubtitles}
                    onChange={async (event) => {
                      if (!event.target.checked) {
                        void onEdit({
                          attachSubtitle: false,
                          attachSubtitleId: '',
                        });
                        return;
                      }
                      // 勾选时 id 失效（旧草稿/刷新后下架）按 auto 重选，选不到保持不勾。
                      const picked =
                        draft.catalog.subtitles.find(
                          (s) => s.id === draft.attachSubtitleId
                        ) ??
                        await pickCompanionSubtitle(draft.catalog.subtitles, 'auto');
                      if (picked) {
                        void onEdit({
                          attachSubtitle: true,
                          attachSubtitleId: picked.id,
                        });
                      }
                    }}
                  />
                  同时导出字幕
                </label>
                {draft.attachSubtitle && (
                  <Select
                    size="sm"
                    disabled={loading}
                    value={
                      companionSubtitleSelected ? draft.attachSubtitleId : ''
                    }
                    placeholder="选择字幕"
                    options={companionSubtitleOptions}
                    // 菜单挂进面板内部：指针移到菜单不离开面板，悬停不关闭。
                    getPopupContainer={() => morePanelRef.current}
                    onChange={(nextValue) =>
                      void onEdit({
                        attachSubtitle: true,
                        attachSubtitleId: nextValue,
                      })
                    }
                  />
                )}
                {!hasSubtitles && (
                  <span className="draft-companion-empty">
                    该视频没有可用字幕
                  </span>
                )}
              </div>
              <p className="draft-companion-hint">
                字幕由 B 站 AI 自动生成或用户上传，可能存在错别字，仅供参考
              </p>
              <div className="draft-companion-row">
                <label>
                  <input
                    type="checkbox"
                    checked={draft.attachDanmaku}
                    disabled={danmakuUnavailable}
                    onChange={(event) =>
                      void onEdit({
                        attachDanmaku: event.target.checked,
                      })
                    }
                  />
                  同时导出弹幕（XML + ASS）
                </label>
                {danmakuUnavailable && (
                  <span className="draft-companion-empty">该视频暂无弹幕</span>
                )}
              </div>
              <p className="draft-companion-hint">
                弹幕为 B 站实时弹幕，切片时自动按时间裁剪；ASS 可直接挂载播放
              </p>
            </div>
          }
        >
          <button
            type="button"
            className="icon-button"
            disabled={loading}
            aria-label="更多导出选项"
          >
            <EllipsisVertical size={16} />
          </button>
        </Popover>
      )}
      <span className="draft-size">{sizeLabel(draftEstimate(draft))}</span>
    </fieldset>
  );
}
