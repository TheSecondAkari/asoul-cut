/**
 * 回归用例 -> 正式下载任务输入 的构造逻辑与默认输出目录解析。
 * 服务范围：dev/DevRegression 单用例执行（executeCase）。
 * 与正式链路完全一致：resolveVideoInfo/resolvePlayablePart/resolveClipBoundaries/
 * createExportPlan，只额外固定了选轨策略、切片片段和回归文件名/context。
 */
import { runtime } from '../../platform/runtime';
import {
  resolveClipBoundaries,
  resolvePlayablePart,
  resolveVideoInfo,
  type BilibiliTrack,
  type PlayablePart,
  type VideoInfo,
  type VideoPart,
  type VideoQuality,
} from '../../services/bilibili/bilibili';
import { createExportPlan, isMediaOutput, type OutputKind } from '../../services/export/exportPlanner';
import { normalizeOutputFilename } from '../../services/export/outputNaming';
import {
  createDirectory,
  joinPath,
  pathExists,
} from '../../platform/filesystem';
import type { DownloadTaskInput } from '../../services/tasks/downloadTasks';
import {
  FILENAME_PREFIX,
  TASK_CONTEXT_NAMESPACE,
  UNSUPPORTED_DURATION_MESSAGE,
  VIDEO_CLIP_FIRST_SEGMENT,
  VIDEO_CLIP_LAST_SEGMENT,
  type CaseDef,
  type SampleKey,
} from './regressionCases';

// DEV 面板把回归产物收拢到桌面项目内 .tmp/dev-test/，避免污染用户下载目录。
const DEVREG_TEMP_FOLDER_NAME = '.tmp';
const DEVREG_OUTPUT_FOLDER_NAME = 'dev-test';
const DEVREG_DIRECTORY_STORAGE_KEY = 'devreg-output-directory-v1';

/** 确保项目 .tmp/dev-test 目录存在。 */
export async function ensureDefaultDevregDirectory(): Promise<string> {
  const tempDirectory = await joinPath(
    runtime.appRoot,
    DEVREG_TEMP_FOLDER_NAME,
    DEVREG_OUTPUT_FOLDER_NAME
  );
  if (!(await pathExists(tempDirectory))) {
    await createDirectory(tempDirectory);
  }
  return tempDirectory;
}

/** 解析回归输出目录：localStorage 覆盖存在则用它，否则确保默认目录。 */
export async function resolveInitialDevregDirectory(): Promise<string> {
  try {
    const override = window.localStorage.getItem(DEVREG_DIRECTORY_STORAGE_KEY);
    if (override && (await pathExists(override))) {
      return override;
    }
  } catch {
    // localStorage 不可用时静默退回默认目录
  }
  return ensureDefaultDevregDirectory();
}

export const DEVREG_DIRECTORY_KEY = DEVREG_DIRECTORY_STORAGE_KEY;

/** 选视频画质：highest 取第一个；free-480 优先 qn=32 免费档，否则最低免费画质。 */
function pickQuality(
  part: PlayablePart,
  strategy: 'free-480' | 'highest'
): VideoQuality {
  if (strategy === 'highest') {
    const highest = part.qualities[0];
    if (!highest) throw new Error('没有可用视频画质');
    return highest;
  }
  // 免费 480P（qn=32）优先，样本不支持时回退到最低免费画质
  const preferred = part.qualities.find(
    (quality) => quality.id === 32 && quality.access === 'free'
  );
  if (preferred) return preferred;
  const free = part.qualities
    .filter((quality) => quality.access === 'free')
    .sort((a, b) => a.video.bandwidth - b.video.bandwidth);
  if (!free.length) throw new Error('当前账号没有免费画质');
  return free[0];
}

/** 选音频轨道：按策略选 FLAC / EC-3 / AAC 最高码率，缺轨道抛中文错误（面板按跳过处理）。 */
function pickAudio(
  part: PlayablePart,
  strategy: 'aac-best' | 'flac' | 'ec3'
): BilibiliTrack {
  if (strategy === 'flac') {
    const flac = part.audioTracks.find((track) => track.codecFamily === 'flac');
    if (!flac) throw new Error('该样本无 FLAC 轨道（可能需要大会员）');
    return flac;
  }
  if (strategy === 'ec3') {
    const ec3 = part.audioTracks.find((track) => track.codecFamily === 'ec3');
    if (!ec3) throw new Error('该样本无杜比 EC-3 音轨（可能需要大会员）');
    return ec3;
  }
  const aacTracks = part.audioTracks
    .filter((track) => track.codecFamily === 'aac')
    .sort((a, b) => b.bandwidth - a.bandwidth);
  if (!aacTracks.length) throw new Error('该样本没有 AAC 音频轨道');
  return aacTracks[0];
}

async function resolveInitialPart(
  source: string,
  signal: AbortSignal,
  outputKind: OutputKind
): Promise<{ video: VideoInfo; part: VideoPart; playable: PlayablePart }> {
  const video = await resolveVideoInfo({ source, signal });
  const part = video.parts.find((item) => item.cid === video.initialPartCid);
  if (!part) throw new Error('无法定位初始分 P');
  const playable: PlayablePart = outputKind === 'danmaku'
    ? { video, part, qualities: [], audioTracks: [], subtitles: [] }
    : await resolvePlayablePart({
        video, part, signal,
        includeSubtitles: true,
        allowEmptyVideo: outputKind !== 'video',
      });
  return { video, part, playable };
}

/**
 * 按用例定义构造 DownloadTaskInput。
 * 依次尝试 def.samples 中的样本 BV（字幕用例借此实现“三样本兜底”），
 * 任一样本成功即返回；全部失败抛出最后一个错误。
 */
export async function buildTaskInput(
  def: CaseDef,
  bvids: Record<SampleKey, string>,
  outputDirectory: string,
  stamp: string,
  signal: AbortSignal
): Promise<DownloadTaskInput> {
  let lastError: Error | null = null;

  for (const sampleKey of def.samples) {
    const source = bvids[sampleKey].trim();
    if (!source) continue;
    try {
      const { video, part, playable } = await resolveInitialPart(
        source,
        signal,
        def.outputKind
      );

      const quality = def.qualityStrategy
        ? pickQuality(playable, def.qualityStrategy)
        : undefined;
      const audio = def.audioStrategy
        ? pickAudio(playable, def.audioStrategy)
        : undefined;
      const subtitle =
        def.outputKind === 'subtitle' ? playable.subtitles[0] : undefined;

      if (def.outputKind === 'subtitle' && !subtitle) {
        lastError = new Error(playable.subtitleError ?? '当前样本没有可用字幕');
        continue;
      }
      if (def.outputKind === 'danmaku' && video.danmakuCount === 0) {
        lastError = new Error('当前样本没有可用弹幕');
        continue;
      }

      // 视频按 sidx 边界；音频/字幕/弹幕用秒数范围。
      let rangeOptions:
        | Pick<
            Parameters<typeof createExportPlan>[0],
            'startSeconds' | 'endSeconds' | 'durationSeconds' | 'clipBoundaries'
          >
        | undefined;
      if (def.clip?.kind === 'video-sidx') {
        if (!quality) throw new Error('切片视频缺少画质');
        const clipBoundaries = await resolveClipBoundaries({
          video,
          part,
          track: quality.video,
          kind: 'video',
          signal,
        });
        // 固定第 7–25 个片段（1-based），不从 0 开始；不足 25 个片段
        // 说明该样本时长不支持本用例，按跳过处理。
        const startSeconds =
          clipBoundaries.startTimes[VIDEO_CLIP_FIRST_SEGMENT - 1];
        const endSeconds = clipBoundaries.endTimes[VIDEO_CLIP_LAST_SEGMENT - 1];
        if (startSeconds === undefined || endSeconds === undefined) {
          throw new Error(UNSUPPORTED_DURATION_MESSAGE);
        }
        rangeOptions = { startSeconds, endSeconds, clipBoundaries };
      } else if (def.clip?.kind === 'audio-duration' || def.clip?.kind === 'time-range') {
        // 固定 27–95s；分 P 时长不足 95s 时按跳过处理（容差与
        // createExportPlan 的上限校验一致）。
        if (part.durationSeconds < def.clip.endSeconds - 0.05) {
          throw new Error(UNSUPPORTED_DURATION_MESSAGE);
        }
        rangeOptions = {
          startSeconds: def.clip.startSeconds,
          durationSeconds: def.clip.endSeconds - def.clip.startSeconds,
        };
      }

      const plan = await createExportPlan({
        scope: def.scope,
        outputKind: def.outputKind,
        selection: {
          video,
          part,
          quality: def.outputKind === 'video' ? quality : undefined,
          audio: isMediaOutput(def.outputKind) ? audio : undefined,
          subtitle,
        },
        ...rangeOptions,
      });

      return {
        plan,
        outputDirectory,
        outputFilename: normalizeOutputFilename(
          `${FILENAME_PREFIX}${def.id}-${stamp}`
        ),
        context: {
          namespace: TASK_CONTEXT_NAMESPACE,
          version: 1,
          caseId: def.id,
        },
      };
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError ?? new Error('没有可用样本');
}

/** 解析失败文案是否属于“样本不支持，按跳过处理”的已知情况。 */
export function isSkippableFailure(message: string): boolean {
  return (
    message.includes('没有可用字幕') ||
    message.includes('没有可用弹幕') ||
    message.includes('无 FLAC') ||
    message.includes('无杜比') ||
    message.includes('没有免费画质') ||
    message.includes('时长不支持')
  );
}
