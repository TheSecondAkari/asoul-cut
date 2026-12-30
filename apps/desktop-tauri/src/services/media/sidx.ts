/** 内核 sidx 协议的展示类型；解析、边界与下载区间算法仅在 Rust。 */
export type ByteRange = { start: number; end: number };
export type SidxSegment = {
  startSeconds: number; endSeconds: number; durationSeconds: number;
  byteRange: ByteRange; startsWithSap: boolean; sapType: number; sapDeltaSeconds: number;
};
export type SidxIndex = { segments: SidxSegment[]; headRange: ByteRange };
export type ClipBoundaryOptions = { startTimes: number[]; endTimes: number[]; index: SidxIndex };
export type ClipTrackPlan = {
  headRange: ByteRange; mediaRange: ByteRange;
  ffmpegStartSeconds: number; ffmpegDurationSeconds: number; downloadBytes: number;
};
