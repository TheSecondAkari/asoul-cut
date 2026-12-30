import {
  getMediaTrackKey,
  resolveVideoInfo,
  resolvePlayablePart,
  resolveClipBoundaries,
  type BilibiliTrack,
  type PlayablePart,
  type SubtitleSourceKind,
  type VideoInfo,
  type VideoPart,
} from '../bilibili/bilibili';
import { matchBatchTracks, type BatchPreferences } from './batchDownload';
import {
  createExportPlan,
  isMediaOutput,
  type DownloadScope,
  type OutputKind,
} from '../export/exportPlanner';
import { pickCompanionSubtitle } from '../export/companionSubtitle';
import type { ExportCompanionSettings } from '../settings/settings';
import type { DownloadTaskInput } from './downloadTasks';
import type { ClipBoundaryOptions } from '../media/sidx';
import { normalizeOutputFilename, withClipRange } from '../export/outputNaming';

const subtitleSourceKinds: SubtitleSourceKind[] = [
  'user',
  'ai-transcribe',
  'ai-translate',
  'unknown',
];

/**
 * 视频任务“不要音频”的 audioKey 哨兵值。
 * 真实轨道 key 由 id/编码/码率拼成，不会与它相同。
 */
export const NO_AUDIO_KEY = 'none';

/** 仅视频模式允许纯画面导出；音频模式仍必须有音轨。 */
export function hasNoAudio(
  draft: Pick<DownloadDraft, 'outputKind' | 'audioKey'>
): boolean {
  return draft.outputKind === 'video' && draft.audioKey === NO_AUDIO_KEY;
}

export type SafeTrack = Omit<BilibiliTrack, 'urls'>;
export type DraftCatalog = {
  qualities: Array<{
    key: string;
    id: number;
    label: string;
    access: 'free' | 'login' | 'vip';
    video: SafeTrack;
  }>;
  audioTracks: SafeTrack[];
  subtitles: Array<{
    id: string;
    language: string;
    label: string;
    sourceKind: SubtitleSourceKind;
  }>;
  /** 全视频弹幕汇总数（来自 view.stat），仅用于 UI 置灰提示。 */
  danmakuCount?: number;
};
export type DownloadDraft = {
  id: string;
  status: 'draft';
  version: 1;
  createdAt: string;
  video: Pick<
    VideoInfo,
    | 'aid'
    | 'bvid'
    | 'canonicalUrl'
    | 'title'
    | 'coverUrl'
    | 'owner'
    | 'durationSeconds'
  >;
  part: VideoPart;
  catalog: DraftCatalog;
  preferences: BatchPreferences;
  qualityKey: string;
  audioKey: string;
  subtitleId: string;
  scope: DownloadScope;
  outputKind: OutputKind;
  start: string;
  end: string;
  outputDirectory: string;
  outputFilename: string;
  sourceLabel?: string;
  // 主产物成功后的附带项（仅 video/audio）；attachSubtitleId 指向 catalog 字幕。
  attachSubtitle: boolean;
  attachSubtitleId: string;
  attachDanmaku: boolean;
};

/** 旧版本草稿读入时补齐附带项默认值，缺失一律按关闭处理。 */
export function normalizeStoredDraft(draft: DownloadDraft): DownloadDraft {
  return {
    ...draft,
    catalog: {
      ...draft.catalog,
      subtitles: draft.catalog.subtitles.map((subtitle) => ({
        ...subtitle,
        sourceKind: subtitleSourceKinds.includes(subtitle.sourceKind)
          ? subtitle.sourceKind
          : 'unknown',
      })),
    },
    attachSubtitle: draft.attachSubtitle === true,
    attachSubtitleId:
      typeof draft.attachSubtitleId === 'string' ? draft.attachSubtitleId : '',
    attachDanmaku: draft.attachDanmaku === true,
  };
}

export function safeCatalog(playable: PlayablePart): DraftCatalog {
  const safe = ({ urls: _urls, ...track }: BilibiliTrack): SafeTrack => track;
  return {
    qualities: playable.qualities.map(({ video, ...quality }) => ({
      ...quality,
      video: safe(video),
    })),
    audioTracks: playable.audioTracks.map(safe),
    subtitles: playable.subtitles.map(({ url: _url, ...subtitle }) => subtitle),
    danmakuCount: playable.video.danmakuCount,
  };
}

// This conversion is for matching/display only. Download inputs always use fresh resources.
export function catalogPlayable(draft: DownloadDraft): PlayablePart {
  return {
    video: {
      ...draft.video,
      parts: [draft.part],
      initialPartCid: draft.part.cid,
    },
    part: draft.part,
    qualities: draft.catalog.qualities.map((q) => ({
      ...q,
      video: { ...q.video, urls: [] },
    })),
    audioTracks: draft.catalog.audioTracks.map((a) => ({ ...a, urls: [] })),
    subtitles: draft.catalog.subtitles.map((s) => ({ ...s, url: '' })),
  };
}

/**
 * 按全局附带设置给新建草稿置默认勾选：无匹配字幕时保持不勾选；
 * 仅作用于 video/audio 草稿，字幕/弹幕独立导出不叠加附带项。
 */
export async function applyCompanionDefaults(
  draft: DownloadDraft,
  companions: ExportCompanionSettings
): Promise<DownloadDraft> {
  if (!isMediaOutput(draft.outputKind)) {
    return {
      ...draft,
      attachSubtitle: false,
      attachSubtitleId: '',
      attachDanmaku: false,
    };
  }
  let attachSubtitle = false;
  let attachSubtitleId = '';
  if (companions.subtitle.enabled) {
    const picked = await pickCompanionSubtitle(
      draft.catalog.subtitles,
      companions.subtitle.language
    );
    if (picked) {
      attachSubtitle = true;
      attachSubtitleId = picked.id;
    }
  }
  const attachDanmaku = companions.danmaku.enabled;
  return {
    ...draft,
    attachSubtitle,
    attachSubtitleId,
    attachDanmaku,
  };
}

export async function applyDraftPreferences(
  draft: DownloadDraft,
  preferences: BatchPreferences
): Promise<DownloadDraft> {
  const playable = catalogPlayable(draft);
  const video = await matchBatchTracks(playable, {
    ...preferences,
    outputKind: 'video',
  });
  // Audio remains independently selectable when strict video matching fails.
  const audio = await matchBatchTracks(playable, {
    ...preferences,
    outputKind: 'audio',
  });
  const qualityKey = video.quality?.key ?? '';
  return {
    ...draft,
    preferences: { ...preferences },
    qualityKey,
    audioKey: audio.audio ? getMediaTrackKey(audio.audio) : '',
    ...(qualityKey !== draft.qualityKey &&
    draft.outputKind === 'video' &&
    draft.scope === 'clip'
      ? { start: '', end: '' }
      : {}),
  };
}

export async function createDownloadDraft(
  playable: PlayablePart,
  preferences: BatchPreferences,
  outputDirectory: string,
  outputFilename: string,
  sourceLabel?: string
): Promise<DownloadDraft> {
  const { aid, bvid, canonicalUrl, title, coverUrl, owner, durationSeconds } =
    playable.video;
  return applyDraftPreferences(
    {
      id: crypto.randomUUID(),
      version: 1,
      status: 'draft',
      createdAt: new Date().toISOString(),
      video: {
        aid,
        bvid,
        canonicalUrl,
        title,
        coverUrl,
        owner,
        durationSeconds,
      },
      part: playable.part,
      catalog: safeCatalog(playable),
      preferences: { ...preferences },
      qualityKey: '',
      audioKey: '',
      subtitleId: '',
      scope: 'full',
      outputKind: 'video',
      start: '',
      end: '',
      outputDirectory,
      outputFilename,
      sourceLabel,
      attachSubtitle: false,
      attachSubtitleId: '',
      attachDanmaku: false,
    },
    preferences
  );
}

export function draftError(draft: DownloadDraft): string | undefined {
  if (!draft.outputDirectory.trim()) return '请选择输出目录';
  if (!draft.outputFilename.trim()) return '请填写文件名';
  if (
    draft.outputKind === 'video' &&
    !draft.catalog.qualities.some((q) => q.key === draft.qualityKey)
  )
    return '请选择可用的视频轨道';
  if (
    isMediaOutput(draft.outputKind) &&
    !hasNoAudio(draft) &&
    !draft.catalog.audioTracks.some(
      (a) => getMediaTrackKey({ ...a, urls: [] }) === draft.audioKey
    )
  )
    return '请选择可用的音频轨道';
  if (
    draft.outputKind === 'subtitle' &&
    !draft.catalog.subtitles.some((s) => s.id === draft.subtitleId)
  )
    return '请选择字幕';
  if (
    draft.scope === 'clip' &&
    (draft.start === '' ||
      draft.end === '' ||
      !Number.isFinite(Number(draft.start)) ||
      !Number.isFinite(Number(draft.end)) ||
      Number(draft.start) < 0 ||
      Number(draft.end) - Number(draft.start) < 0.1 ||
      Number(draft.end) > draft.part.durationSeconds + 0.05)
  )
    return '请选择有效的切片范围';
}

export async function refreshDraft(
  draft: DownloadDraft,
  signal?: AbortSignal
): Promise<PlayablePart> {
  const video = await resolveVideoInfo({
    source: draft.video.canonicalUrl,
    signal,
  });
  const part = video.parts.find(
    (p) => p.cid === draft.part.cid && p.page === draft.part.page
  );
  if (!part) throw new Error('原视频分 P 已变化，请重新添加');
  if (draft.outputKind === 'danmaku') {
    // 弹幕独立任务只刷新分 P 元数据；保留草稿轨道目录方便以后切回媒体模式。
    return { ...catalogPlayable(draft), video, part };
  }
  return resolvePlayablePart({
    video,
    part,
    signal,
    // 任何产物模式都要拉字幕清单：附带字幕勾选框的启用态依赖它，
    // 若只在已勾选后才拉，视频/音频模式下用户将永远无法勾选附带字幕。
    includeSubtitles: true,
    allowEmptyVideo: true,
  });
}

export async function draftBoundaries(
  draft: DownloadDraft,
  playable: PlayablePart,
  signal?: AbortSignal
): Promise<ClipBoundaryOptions> {
  const quality = playable.qualities.find((q) => q.key === draft.qualityKey);
  if (!quality) throw new Error('所选视频轨道已不可用，请重新选择');
  return resolveClipBoundaries({
    video: playable.video,
    part: playable.part,
    track: quality.video,
    kind: 'video',
    signal,
  });
}

export async function prepareDraftInput(
  draft: DownloadDraft,
  signal?: AbortSignal
): Promise<DownloadTaskInput> {
  const error = draftError(draft);
  if (error) throw new Error(error);
  const playable = await refreshDraft(draft, signal);
  const quality = playable.qualities.find((q) => q.key === draft.qualityKey);
  const audio = playable.audioTracks.find(
    (a) => getMediaTrackKey(a) === draft.audioKey
  );
  const subtitle = playable.subtitles.find((s) => s.id === draft.subtitleId);
  if (
    (draft.outputKind === 'video' && !quality) ||
    (isMediaOutput(draft.outputKind) && !hasNoAudio(draft) && !audio) ||
    (draft.outputKind === 'subtitle' && !subtitle)
  )
    throw new Error('原轨道已不可用，请刷新轨道后手动调整');
  const clipBoundaries =
    draft.scope === 'clip' && draft.outputKind === 'video'
      ? await draftBoundaries(draft, playable, signal)
      : undefined;
  // 附带字幕以刷新后的清单为准：id 失效（下架/AI 重生成）时静默不带，不阻塞任务。
  const companionSubtitle =
    isMediaOutput(draft.outputKind) && draft.attachSubtitle
      ? playable.subtitles.find(
          (candidate) => candidate.id === draft.attachSubtitleId
        )
      : undefined;
  return {
    plan: await createExportPlan({
      scope: draft.scope,
      outputKind: draft.outputKind,
      selection: {
        video: playable.video,
        part: playable.part,
        quality: draft.outputKind === 'video' ? quality : undefined,
        audio:
          isMediaOutput(draft.outputKind) && !hasNoAudio(draft)
            ? audio
            : undefined,
        subtitle: draft.outputKind === 'subtitle' ? subtitle : undefined,
      },
      startSeconds: Number(draft.start),
      endSeconds: Number(draft.end),
      durationSeconds: Number(draft.end) - Number(draft.start),
      clipBoundaries,
      companionSubtitle,
      companionDanmaku:
        isMediaOutput(draft.outputKind) && draft.attachDanmaku ? {} : undefined,
    }),
    outputDirectory: draft.outputDirectory,
    outputFilename:
      draft.scope === 'clip'
        ? withClipRange(
            draft.outputFilename,
            Number(draft.start),
            Number(draft.end)
          )
        : normalizeOutputFilename(draft.outputFilename),
  };
}

export function isDownloadDraft(value: unknown): value is DownloadDraft {
  if (!value || typeof value !== 'object') return false;
  const d = value as DownloadDraft;
  const record = (v: unknown): v is Record<string, any> =>
    Boolean(v) && typeof v === 'object';
  const range = (v: unknown) =>
    record(v) &&
    Number.isSafeInteger(v.start) &&
    Number.isSafeInteger(v.end) &&
    v.start >= 0 &&
    v.end >= v.start;
  const track = (v: unknown) =>
    record(v) &&
    Number.isSafeInteger(v.id) &&
    Number.isFinite(v.bandwidth) &&
    v.bandwidth >= 0 &&
    typeof v.codecs === 'string' &&
    ['h264', 'hevc', 'av1', 'aac', 'flac', 'ec3'].includes(v.codecFamily) &&
    range(v.initializationRange) &&
    range(v.indexRange) &&
    !('urls' in v);
  return (
    d.version === 1 &&
    d.status === 'draft' &&
    typeof d.id === 'string' &&
    typeof d.createdAt === 'string' &&
    /^BV[0-9A-Za-z]{10}$/.test(d.video?.bvid) &&
    typeof d.video.title === 'string' &&
    typeof d.video.owner?.name === 'string' &&
    typeof d.video.canonicalUrl === 'string' &&
    typeof d.video.coverUrl === 'string' &&
    Number.isSafeInteger(d.part?.cid) &&
    Number.isSafeInteger(d.part.page) &&
    typeof d.part.title === 'string' &&
    Number.isFinite(d.part.durationSeconds) &&
    d.part.durationSeconds > 0 &&
    Array.isArray(d.catalog?.qualities) &&
    d.catalog.qualities.every(
      (q) =>
        record(q) &&
        typeof q.key === 'string' &&
        Number.isSafeInteger(q.id) &&
        typeof q.label === 'string' &&
        ['free', 'login', 'vip'].includes(q.access) &&
        track(q.video)
    ) &&
    Array.isArray(d.catalog.audioTracks) &&
    d.catalog.audioTracks.every(track) &&
    Array.isArray(d.catalog.subtitles) &&
    d.catalog.subtitles.every(
      (s) =>
        record(s) &&
        !('url' in s) &&
        (['id', 'language', 'label'] as const).every(
          (k) => typeof s[k] === 'string'
        ) &&
        (!('sourceKind' in s) ||
          subtitleSourceKinds.includes(s.sourceKind as SubtitleSourceKind))
    ) &&
    (d.catalog.danmakuCount === undefined ||
      (Number.isSafeInteger(d.catalog.danmakuCount) &&
        (d.catalog.danmakuCount as number) >= 0)) &&
    (!('attachSubtitle' in d) || typeof d.attachSubtitle === 'boolean') &&
    (!('attachSubtitleId' in d) || typeof d.attachSubtitleId === 'string') &&
    (!('attachDanmaku' in d) || typeof d.attachDanmaku === 'boolean') &&
    ['full', 'clip'].includes(d.scope) &&
    ['video', 'audio', 'subtitle', 'danmaku'].includes(d.outputKind) &&
    [
      'qualityKey',
      'audioKey',
      'subtitleId',
      'start',
      'end',
      'outputDirectory',
      'outputFilename',
    ].every((k) => typeof (d as any)[k] === 'string') &&
    record(d.preferences) &&
    ['h264', 'hevc', 'av1'].includes(d.preferences.videoCodec) &&
    ['aac', 'flac', 'ec3'].includes(d.preferences.audioCodec) &&
    [0, 2160, 1080, 720, 480, 360].includes(d.preferences.maxHeight) &&
    typeof d.preferences.allowFallback === 'boolean'
  );
}
