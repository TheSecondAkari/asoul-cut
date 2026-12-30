/** 共享内核协议的前端展示模型；B 站原始响应只在 Rust 解析。 */
import type { ByteRange } from '../media/sidx';
import type { VideoCollection } from './videoCollection';
export type BilibiliTrack = {
  id: number;
  urls: string[];
  bandwidth: number;
  codecs: string;
  codecFamily: 'h264' | 'hevc' | 'av1' | 'aac' | 'flac' | 'ec3';
  width?: number;
  height?: number;
  frameRate?: number;
  initializationRange: ByteRange;
  indexRange: ByteRange;
};
export type VideoPart = {
  cid: number;
  page: number;
  title: string;
  durationSeconds: number;
};
export type VideoInfo = {
  aid: number;
  bvid: string;
  canonicalUrl: string;
  title: string;
  coverUrl: string;
  owner: { mid: number; name: string };
  description?: string;
  publishedAt?: string;
  durationSeconds: number;
  parts: VideoPart[];
  initialPartCid: number;
  // 全视频弹幕汇总数，缺失表示接口未提供；仅用于界面可用性提示。
  danmakuCount?: number;
  collection?: VideoCollection;
  collectionError?: string;
};
export type QualityAccess = 'free' | 'login' | 'vip';
export type VideoQuality = {
  key: string;
  id: number;
  label: string;
  access: QualityAccess;
  video: BilibiliTrack;
};
/** 字幕来源：用户上传 / AI 转写 / AI 翻译 / 无法判定（不硬猜）。 */
export type SubtitleSourceKind =
  | 'user'
  | 'ai-transcribe'
  | 'ai-translate'
  | 'unknown';
export type BilibiliSubtitle = {
  id: string;
  language: string;
  label: string;
  url: string;
  sourceKind: SubtitleSourceKind;
};
export type PlayablePart = {
  video: VideoInfo;
  part: VideoPart;
  qualities: VideoQuality[];
  audioTracks: BilibiliTrack[];
  subtitles: BilibiliSubtitle[];
  subtitleError?: string;
};
export type ExportSelection = {
  video: VideoInfo;
  part: VideoPart;
  quality?: VideoQuality;
  audio?: BilibiliTrack;
  subtitle?: BilibiliSubtitle;
};
