/**
 * BatchVideoGroup —— 批量列表中单个视频块（组选框 + 可见分 P 勾选 + 惰性加载入口）。
 * 服务范围：BatchDownloadPanel 容器；纯展示+回调，勾选集合与请求编排由容器持有。
 * 搜索时容器通过 visibleParts 传入子集：组级命中传全量分 P，仅分 P 命中传命中行，
 * 组选框的勾选/半选与计数均以可见行为准，避免把未展示的分 P 纳入选择。
 */
import type { VideoInfo, VideoPart } from '../../../services/bilibili/bilibili';
import { batchPartKey } from '../../../services/tasks/batchDownload';
import type { CollectionEntry } from '../../../services/bilibili/videoCollection';
import { Button } from '../common/Button';
import { GroupCheckbox } from './GroupCheckbox';

/** 关键词首次命中高亮：调用方保证 keyword 已 trim+lowercase，比较不区分大小写。 */
function Highlight({ text, keyword }: { text: string; keyword: string }) {
  if (!keyword) return <>{text}</>;
  const index = text.toLowerCase().indexOf(keyword);
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + keyword.length)}</mark>
      {text.slice(index + keyword.length)}
    </>
  );
}

export function BatchVideoGroup({
  entry,
  info,
  visibleParts,
  partMatchOnly,
  highlight,
  isCurrentVideo,
  initialPartCid,
  selected,
  busy,
  failureMessage,
  onToggleEntry,
  onLoadEntry,
  onTogglePart,
}: {
  entry: CollectionEntry;
  /** 已加载的分 P 信息；未加载时只显示视频级惰性勾选项。 */
  info: VideoInfo | undefined;
  /** 当前可见分 P（全量或搜索命中子集）；info 未加载时为 null。 */
  visibleParts: VideoPart[] | null;
  /** 本组仅因分 P 命中而展示（组级标题/BV/章节未命中）。 */
  partMatchOnly: boolean;
  /** 搜索关键词（已归一化小写），用于命中高亮。 */
  highlight: string;
  isCurrentVideo: boolean;
  initialPartCid: number;
  selected: Set<string>;
  busy: boolean;
  failureMessage?: string;
  /** 整视频勾选/取消（容器按可见分 P 处理，未加载为惰性键）。 */
  onToggleEntry: (checked: boolean) => void;
  /** “读取分 P / 重试”按钮：容器在统一 abort 门控下发请求。 */
  onLoadEntry: (entry: CollectionEntry) => void;
  onTogglePart: (key: string, checked: boolean) => void;
}) {
  const parts = visibleParts ?? [];
  const keys = parts.map((p) => batchPartKey(entry.bvid, p.cid));
  const count = keys.filter((key) => selected.has(key)).length;
  const lazySelected = !info && selected.has(entry.bvid);
  const checked = info ? keys.length > 0 && count === keys.length : lazySelected;
  const mixed = info ? count > 0 && count < keys.length : false;

  return (
    <div className="batch-video" key={entry.bvid} data-bvid={entry.bvid}>
      <div className="batch-video-heading">
        <GroupCheckbox
          label={`选择视频 ${entry.title}`}
          disabled={busy}
          checked={checked}
          mixed={mixed}
          onChange={() => onToggleEntry(!checked)}
        />
        <div>
          <strong>
            <Highlight
              text={`${entry.order} · ${entry.title}`}
              keyword={highlight}
            />
          </strong>
          <small>
            <Highlight
              text={[entry.section, entry.bvid].filter(Boolean).join(' · ')}
              keyword={highlight}
            />
            {isCurrentVideo && ' · 当前 P'}
            {partMatchOnly && (
              <em className="batch-part-match-hint">
                {' '}
                · {parts.length} 个分 P 匹配
              </em>
            )}
          </small>
        </div>
        {!info && (
          <Button
            variant="text"
            disabled={busy}
            onClick={() => onLoadEntry(entry)}
          >
            读取分 P / 重试
          </Button>
        )}
      </div>
      {failureMessage && <p className="error-state">{failureMessage}</p>}
      {info && info.parts.length > 1 && parts.length > 0 && (
        <div className="batch-parts">
          {parts.map((part) => {
            const key = batchPartKey(entry.bvid, part.cid);
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selected.has(key)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    onTogglePart(key, checked);
                  }}
                />
                <span>
                  <Highlight
                    text={`P${part.page} · ${part.title}`}
                    keyword={highlight}
                  />
                </span>
                {part.cid === initialPartCid && isCurrentVideo && (
                  <small>当前 P</small>
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
