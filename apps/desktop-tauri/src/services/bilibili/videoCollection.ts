/** Rust 已归一化的合集预览与分页结果类型。 */
export type CollectionPartPreview = {
  cid: number; page: number; title: string; durationSeconds: number;
};
export type CollectionEntryPreview = {
  aid: number; parts: CollectionPartPreview[]; coverUrl: string;
  owner: { mid: number; name: string }; description?: string;
  publishedAt?: number; durationSeconds: number;
};
export type CollectionEntry = {
  bvid: string; title: string; section: string; order: number; preview?: CollectionEntryPreview;
};
export type VideoCollection = {
  id: number; mid: number; title: string; total?: number;
  complete: boolean; entries: CollectionEntry[];
};
