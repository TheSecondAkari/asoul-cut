/**
 * DEV 回归用例定义：三类样本（免费/HiFi/杜比）× 四件套 + 字幕/弹幕完整与切片，共 16 条。
 * 服务范围：dev/DevRegression 面板渲染勾选列表，dev/regressionPlan 据此构造任务。
 * 每条用例只描述“选什么轨道、切不切片”，实际下载全部走正式解析与任务队列。
 */
import type {
  DownloadScope,
  OutputKind,
} from '../../services/export/exportPlanner';

export type SampleKey = 'free' | 'hifi' | 'dolby';
export type SectionKey = SampleKey | 'subtitle' | 'danmaku';

/** 用例行在面板内的即时运行态（区别于持久化任务的 status）。 */
export type CaseRuntime =
  | { phase: 'preparing' }
  | { phase: 'queued'; taskId: string }
  | { phase: 'cancelled'; message: string }
  | { phase: 'skipped'; message: string }
  | { phase: 'error'; message: string };

export type CaseDef = {
  id: string;
  label: string;
  desc: string;
  section: SectionKey;
  group: 'light' | 'heavy';
  samples: SampleKey[];
  scope: DownloadScope;
  outputKind: OutputKind;
  qualityStrategy?: 'free-480' | 'highest';
  audioStrategy?: 'aac-best' | 'flac' | 'ec3';
  // 视频切片固定取第 7-25 个 sidx 片段（1-based）；音频/字幕/弹幕切片固定取 27-95s。
  // 样本时长/片段不足时由 regressionPlan 抛出“时长不支持”，面板按跳过处理。
  clip?:
    | { kind: 'video-sidx' }
    | { kind: 'audio-duration' | 'time-range'; startSeconds: number; endSeconds: number };
};

/** 回归产物文件名前缀（同时作为清理归属校验依据）。 */
export const FILENAME_PREFIX = 'devreg-';
/** 任务 context 命名空间：清理时据此识别回归任务，不用文件名前缀判断归属。 */
export const TASK_CONTEXT_NAMESPACE = 'dev-regression';
/** 批量执行时每条用例入队前的间隔，避免 playurl 等接口请求过于频繁。 */
export const BATCH_INTERVAL_MS = 1000;

// 视频切片：第 7 个到第 25 个片段（含端点，1-based）。
export const VIDEO_CLIP_FIRST_SEGMENT = 7;
export const VIDEO_CLIP_LAST_SEGMENT = 25;
// 音频切片：27s 到 95s（含端点）。
export const AUDIO_CLIP_START_SECONDS = 27;
export const AUDIO_CLIP_END_SECONDS = 95;
/** 视频片段数或分 P 时长不足时的统一提示（按跳过处理，不算失败）。 */
export const UNSUPPORTED_DURATION_MESSAGE = '该用例视频时长不支持';

export const sampleKeys: SampleKey[] = ['free', 'hifi', 'dolby'];

export const defaultBvids: Record<SampleKey, string> = {
  // 54P 歌集：P1 是 5s 封面，切片用例固定取 P2（搁浅，约 231s / 46 个 sidx 片段）
  free: 'BV1rR4y157pq-P2',
  hifi: 'BV1ky4y1Z7bx',
  dolby: 'BV1aM9rBqETq',
};

export const sampleFieldLabels: Record<SampleKey, string> = {
  free: '免费样本 BV（多 P 可填 BV号-P2）',
  hifi: 'HiFi 样本 BV（需大会员）',
  dolby: '杜比样本 BV（需大会员）',
};

export const sectionTitles: Record<SectionKey, string> = {
  free: '免费样本 · AAC 四件套（完整/切片 × 视频/音频）',
  hifi: 'HiFi 样本 · 视频 + FLAC 四件套（大流量）',
  dolby: '杜比样本 · 视频 + EC-3 全景声四件套（大流量）',
  subtitle: '字幕 · 完整/切片 SRT（三个样本依次尝试）',
  danmaku: '弹幕 · 完整/切片 XML + ASS（三个样本依次尝试）',
};

/** 每个样本媒体四件套；字幕与弹幕各提供完整、切片两条独立导出用例。 */
export const regressionCases: CaseDef[] = [
  {
    id: 'free-full-video',
    label: '完整视频 480P + AAC',
    desc: '完整分 P · mp4 双路 mux + faststart',
    section: 'free',
    group: 'light',
    samples: ['free'],
    scope: 'full',
    outputKind: 'video',
    qualityStrategy: 'free-480',
    audioStrategy: 'aac-best',
  },
  {
    id: 'free-clip-video',
    label: '切片视频 480P（sidx 边界）',
    desc: '第 7–25 个 sidx 片段 · range 分片链',
    section: 'free',
    group: 'light',
    samples: ['free'],
    scope: 'clip',
    outputKind: 'video',
    qualityStrategy: 'free-480',
    audioStrategy: 'aac-best',
    clip: { kind: 'video-sidx' },
  },
  {
    id: 'free-full-audio',
    label: '完整音频 AAC（m4a）',
    desc: 'ipod muxer · AAC copy',
    section: 'free',
    group: 'light',
    samples: ['free'],
    scope: 'full',
    outputKind: 'audio',
    audioStrategy: 'aac-best',
  },
  {
    id: 'free-clip-audio',
    label: '切片音频 27–95s AAC（m4a）',
    desc: '27–95s · temp-audio.m4a + 二次切片（旧精简构建 exit -22 链路）',
    section: 'free',
    group: 'light',
    samples: ['free'],
    scope: 'clip',
    outputKind: 'audio',
    audioStrategy: 'aac-best',
    clip: {
      kind: 'audio-duration',
      startSeconds: AUDIO_CLIP_START_SECONDS,
      endSeconds: AUDIO_CLIP_END_SECONDS,
    },
  },
  {
    id: 'hifi-full-video',
    label: '完整视频 1080P 高码率 + FLAC',
    desc: '登录态视频 + FLAC · MP4 stream copy',
    section: 'hifi',
    group: 'heavy',
    samples: ['hifi'],
    scope: 'full',
    outputKind: 'video',
    qualityStrategy: 'highest',
    audioStrategy: 'flac',
  },
  {
    id: 'hifi-clip-video',
    label: '切片视频 高码率 + FLAC',
    desc: '第 7–25 个 sidx 片段 · FLAC MP4 中间链',
    section: 'hifi',
    group: 'heavy',
    samples: ['hifi'],
    scope: 'clip',
    outputKind: 'video',
    qualityStrategy: 'highest',
    audioStrategy: 'flac',
    clip: { kind: 'video-sidx' },
  },
  {
    id: 'hifi-full-audio',
    label: '完整音频 Hi-Res FLAC',
    desc: '约 66MB · flac encoder/muxer',
    section: 'hifi',
    group: 'heavy',
    samples: ['hifi'],
    scope: 'full',
    outputKind: 'audio',
    audioStrategy: 'flac',
  },
  {
    id: 'hifi-clip-audio',
    label: '切片音频 27–95s FLAC',
    desc: '27–95s · flac 切片链',
    section: 'hifi',
    group: 'heavy',
    samples: ['hifi'],
    scope: 'clip',
    outputKind: 'audio',
    audioStrategy: 'flac',
    clip: {
      kind: 'audio-duration',
      startSeconds: AUDIO_CLIP_START_SECONDS,
      endSeconds: AUDIO_CLIP_END_SECONDS,
    },
  },
  {
    id: 'dolby-full-video',
    label: '完整视频（最高画质 + EC-3）',
    desc: '杜比样本 · EC-3 强制 MP4 muxer',
    section: 'dolby',
    group: 'heavy',
    samples: ['dolby'],
    scope: 'full',
    outputKind: 'video',
    qualityStrategy: 'highest',
    audioStrategy: 'ec3',
  },
  {
    id: 'dolby-clip-video',
    label: '切片视频（sidx 边界 + EC-3）',
    desc: '第 7–25 个 sidx 片段 · EC-3 MP4 中间链',
    section: 'dolby',
    group: 'heavy',
    samples: ['dolby'],
    scope: 'clip',
    outputKind: 'video',
    qualityStrategy: 'highest',
    audioStrategy: 'ec3',
    clip: { kind: 'video-sidx' },
  },
  {
    id: 'dolby-full-audio',
    label: '完整音频 杜比全景声 EC-3（m4a）',
    desc: 'ec-3 copy · 强制 mp4 muxer 封装 · 约 1024kbps 5.1',
    section: 'dolby',
    group: 'heavy',
    samples: ['dolby'],
    scope: 'full',
    outputKind: 'audio',
    audioStrategy: 'ec3',
  },
  {
    id: 'dolby-clip-audio',
    label: '切片音频 27–95s EC-3（m4a）',
    desc: '27–95s · ec-3 音频切片 + mp4 封装',
    section: 'dolby',
    group: 'heavy',
    samples: ['dolby'],
    scope: 'clip',
    outputKind: 'audio',
    audioStrategy: 'ec3',
    clip: {
      kind: 'audio-duration',
      startSeconds: AUDIO_CLIP_START_SECONDS,
      endSeconds: AUDIO_CLIP_END_SECONDS,
    },
  },
  {
    id: 'subtitle-srt',
    label: '完整字幕 SRT',
    desc: '三个样本依次尝试，均无字幕时自动跳过',
    section: 'subtitle',
    group: 'light',
    samples: ['free', 'hifi', 'dolby'],
    scope: 'full',
    outputKind: 'subtitle',
  },
  {
    id: 'subtitle-clip-srt',
    label: '切片字幕 27–95s SRT',
    desc: '27–95s · 独立 SRT 导出，三个样本依次尝试',
    section: 'subtitle',
    group: 'light',
    samples: ['free', 'hifi', 'dolby'],
    scope: 'clip',
    outputKind: 'subtitle',
    clip: {
      kind: 'time-range',
      startSeconds: AUDIO_CLIP_START_SECONDS,
      endSeconds: AUDIO_CLIP_END_SECONDS,
    },
  },
  {
    id: 'danmaku-full',
    label: '完整弹幕 XML + ASS',
    desc: '完整分 P · 独立生成 XML + ASS，无需媒体轨道或 FFmpeg',
    section: 'danmaku',
    group: 'light',
    samples: ['free', 'hifi', 'dolby'],
    scope: 'full',
    outputKind: 'danmaku',
  },
  {
    id: 'danmaku-clip',
    label: '切片弹幕 27–95s XML + ASS',
    desc: '27–95s · 独立生成 XML + ASS，无需媒体关键帧',
    section: 'danmaku',
    group: 'light',
    samples: ['free', 'hifi', 'dolby'],
    scope: 'clip',
    outputKind: 'danmaku',
    clip: {
      kind: 'time-range',
      startSeconds: AUDIO_CLIP_START_SECONDS,
      endSeconds: AUDIO_CLIP_END_SECONDS,
    },
  },
];

export const sectionOrder: SectionKey[] = ['free', 'hifi', 'dolby', 'subtitle', 'danmaku'];
