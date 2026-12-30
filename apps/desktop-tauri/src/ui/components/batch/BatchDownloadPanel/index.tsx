/**
 * BatchDownloadPanel —— 添加视频窗口内的合集/多 P 勾选与“补轨建草稿”编排容器。
 * 服务范围：VideoWorkspace 解析出视频后挂载；列表单项渲染下沉到 BatchVideoGroup。
 * 合集/多 P 在弹窗内直接展示本次实际输出目录，并可用系统选择器改到其他目录。
 * 统一选择原则：只做勾选与惰性补 view 请求，正式轨道解析与建草稿复用正式服务，
 * 本组件不构造、不入队任何执行计划。
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FolderOpen } from 'lucide-react';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import { Tooltip } from '../../common/Tooltip';
import {
  buildCollectionVideoInfo,
  resolveCollection,
  resolvePlayablePart,
  resolveVideoInfo,
  type VideoInfo,
  type VideoPart,
} from '../../../../services/bilibili/bilibili';
import {
  batchPartKey,
  batchOutputFilename,
  type BatchPreferences,
} from '../../../../services/tasks/batchDownload';
import {
  applyCompanionDefaults,
  createDownloadDraft,
  type DownloadDraft,
} from '../../../../services/tasks/downloadDrafts';
import type { ExportCompanionSettings } from '../../../../services/settings/settings';
import { getBatchOutputDirectory } from '../../../../services/export/batchOutput';
import { getDownloadsDirectory } from '../../../../platform/filesystem';
import { selectDirectory } from '../../../../platform/directory';
import { getErrorMessage } from '../../../../services/settings/directoryBrowser';
import { isMetadataBlockedError } from '../../../../services/bilibili/metadataErrors';
import type { CollectionEntry } from '../../../../services/bilibili/videoCollection';
import { BatchVideoGroup } from '../BatchVideoGroup';
import './index.css';

/** 列表组的搜索可见模型：组级文本（标题/BV/章节）命中展示整组；仅分 P 命中时
 *  组头保留为上下文、只露出命中分 P；无关键词时全部可见。 */
type FilteredGroup = {
  entry: CollectionEntry;
  info: VideoInfo | undefined;
  /** true=组级命中（或无搜索词）；false=仅靠分 P 命中进入列表。 */
  groupMatched: boolean;
  /** 可见分 P；info 未加载时为 null（渲染惰性勾选项）。 */
  visibleParts: VideoPart[] | null;
};

/** 两级搜索纯逻辑：组级（标题/BV/章节）优先整组命中，否则回退分 P 标题与 P 序号。 */
function matchGroups(
  list: CollectionEntry[],
  infos: Record<string, VideoInfo>,
  keyword: string
): FilteredGroup[] {
  const kw = keyword.trim().toLowerCase();
  const groups: FilteredGroup[] = [];
  for (const entry of list) {
    const info = infos[entry.bvid];
    const parts = info?.parts ?? [];
    if (!kw) {
      groups.push({
        entry,
        info,
        groupMatched: true,
        visibleParts: info ? parts : null,
      });
      continue;
    }
    const groupMatched = `${entry.title} ${entry.bvid} ${entry.section}`
      .toLowerCase()
      .includes(kw);
    if (groupMatched) {
      groups.push({
        entry,
        info,
        groupMatched: true,
        // 未加载分 P 的组只能整组惰性选中，处理时再补 view 展开。
        visibleParts: info ? parts : null,
      });
      continue;
    }
    const matchedParts = parts.filter((part) =>
      `p${part.page} ${part.title}`.toLowerCase().includes(kw)
    );
    if (matchedParts.length) {
      groups.push({
        entry,
        info,
        groupMatched: false,
        visibleParts: matchedParts,
      });
    }
  }
  return groups;
}

export function BatchDownloadPanel({
  video,
  preferences,
  companions,
  defaultDirectory,
  onAdd,
  onAdded,
  onBusy,
  onBack,
}: {
  video: VideoInfo;
  preferences: BatchPreferences;
  companions: ExportCompanionSettings;
  defaultDirectory: string | null;
  onAdd: (items: DownloadDraft[]) => Promise<string[]>;
  onAdded: (ids: string[]) => void;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
}) {
  const [collection, setCollection] = useState(video.collection);
  const [entries, setEntries] = useState<CollectionEntry[]>(
    video.collection?.entries ?? [
      { bvid: video.bvid, title: video.title, section: '', order: 1 },
    ]
  );
  // view 接口的 ugc_season 已携带全部子项的分 P 信息，预构造后勾选零请求；
  // 缺 preview 的条目（如分页补全接口返回的）才在需要时惰性请求 view。
  const cache = useRef<Record<string, VideoInfo> | null>(null);
  if (!cache.current) {
    const initial: Record<string, VideoInfo> = { [video.bvid]: video };
    for (const entry of video.collection?.entries ?? []) {
      const info = buildCollectionVideoInfo(entry);
      if (info) initial[entry.bvid] = info;
    }
    cache.current = initial;
  }
  const [videos, setVideos] = useState(cache.current);
  const [selected, setSelected] = useState(
    new Set([batchPartKey(video.bvid, video.initialPartCid)])
  );
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // 本次导入的输出根：默认取设置里的默认下载目录，可在弹窗里改到系统选择器
  // 授权的新目录；改动只作用于本批，不回写全局设置。
  const [outputDirectory, setOutputDirectory] = useState(defaultDirectory);
  // 真正落盘的目录（合集/多 P 会在根下自动建标题子目录），仅用于展示。
  const [targetDirectory, setTargetDirectory] = useState<string | null>(null);
  const [failures, setFailures] = useState<Record<string, string>>({});
  const prepared = useRef(new Map<string, DownloadDraft>());
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const autoStarted = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      mounted.current = false;
      controller.current?.abort();
    },
    []
  );
  // 合集列表可能很长，初始勾选的是用户粘贴的视频，挂载后滚动到选中位置。
  // 直接取该视频块内最后一个勾选框：多 P 视频它是链接指向的那一 P（组选框为
  // indeterminate 不会被 :checked 命中），单 P 视频或无勾选时回退到标题行。
  useEffect(() => {
    const scope = listRef.current?.querySelector(`[data-bvid="${video.bvid}"]`);
    if (!scope) return;
    const checked = scope.querySelectorAll<HTMLInputElement>('input:checked');
    const last = checked.length ? checked[checked.length - 1] : null;
    (
      last?.closest('label') ??
      last ??
      scope.querySelector('.batch-video-heading')
    )?.scrollIntoView({
      block: 'center',
    });
  }, []);
  // 未设置默认目录时，展示实际回退位置（Downloads/A-SOUL Cut）。
  useEffect(() => {
    if (defaultDirectory) return;
    let active = true;
    void getDownloadsDirectory()
      .then((path) => {
        if (active) setOutputDirectory((current) => current ?? path);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [defaultDirectory]);
  // 展示本批实际写入目录：合集/多 P 与 prepare() 一致，根下追加标题子目录。
  useEffect(() => {
    if (!outputDirectory) return;
    if (!collection && video.parts.length === 1) {
      setTargetDirectory(outputDirectory);
      return;
    }
    let active = true;
    void getBatchOutputDirectory(
      outputDirectory,
      collection?.title || video.title
    )
      .then((path) => {
        if (active) setTargetDirectory(path);
      })
      .catch(() => {
        if (active) setTargetDirectory(outputDirectory);
      });
    return () => {
      active = false;
    };
  }, [outputDirectory, collection, video]);
  const displayed = entries.some((e) => e.bvid === video.bvid)
    ? entries
    : [
        ...entries,
        {
          bvid: video.bvid,
          title: video.title,
          section: '当前视频',
          order: entries.length + 1,
        },
      ];
  const rows = displayed.flatMap((entry) =>
    (videos[entry.bvid]?.parts ?? []).map((part) => ({
      entry,
      part,
      video: videos[entry.bvid],
      key: batchPartKey(entry.bvid, part.cid),
    }))
  );
  const keyword = search.trim().toLowerCase();
  const filteredGroups = matchGroups(displayed, videos, keyword);

  /** 统一请求门控：同一时刻只允许一个解析/补目录操作，卸载或中止后回写状态。 */
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      await action(current.signal);
    } catch (reason) {
      if (mounted.current)
        setError(
          current.signal.aborted
            ? '已停止，未完成项目可以继续处理'
            : getErrorMessage(reason)
        );
    } finally {
      controller.current = null;
      // 本组件状态只能在挂载时回写；但父级忙态 onBusy 必须无条件释放：
      // 成功路径上 onAdded 会同步关闭弹窗、卸载本组件，若用 mounted 守卫，
      // App.addingBusy 将永久残留并锁住侧边栏全部操作。
      if (mounted.current) setBusy(false);
      onBusy(false);
    }
  }
  /** 弹窗内改输出目录：系统选择器会持久授权新目录，取舍只作用于本批草稿。 */
  async function chooseOutputDirectory() {
    try {
      const path = await selectDirectory();
      if (!path || !mounted.current || path === outputDirectory) return;
      // 已备但尚未入队的草稿仍指向旧目录，清掉后重试按新目录重建。
      prepared.current.clear();
      setOutputDirectory(path);
    } catch (reason) {
      if (mounted.current) setError(getErrorMessage(reason));
    }
  }
  async function loadVideo(entry: CollectionEntry, signal: AbortSignal) {
    const cached = cache.current![entry.bvid];
    if (cached) return cached;
    const info = await resolveVideoInfo({ source: entry.bvid, signal });
    if (signal.aborted) throw new Error('已停止');
    cache.current = { ...cache.current!, [entry.bvid]: info };
    setVideos(cache.current);
    // 该视频此前可能以"整视频"形式被惰性选中，加载后展开为全部分 P 键。
    setSelected((current) => {
      if (!current.has(entry.bvid)) return current;
      const next = new Set(current);
      next.delete(entry.bvid);
      info.parts.forEach((part) =>
        next.add(batchPartKey(entry.bvid, part.cid))
      );
      return next;
    });
    setFailures((current) => {
      const next = { ...current };
      delete next[entry.bvid];
      return next;
    });
    return info;
  }
  // 勾选视频组：整组可见时选该组全部分 P（未加载则放视频级惰性键，处理时再补请求）；
  // 仅分 P 命中而露出部分行时，组选框只作用于当前可见的命中分 P，避免选入隐藏行。
  function toggleGroup(group: FilteredGroup, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      next.delete(group.entry.bvid);
      if (!group.info) {
        if (checked) next.add(group.entry.bvid);
        return next;
      }
      for (const part of group.visibleParts ?? []) {
        const key = batchPartKey(group.entry.bvid, part.cid);
        checked ? next.add(key) : next.delete(key);
      }
      return next;
    });
  }
  async function directory(signal: AbortSignal) {
    if (!collection || collection.complete) return displayed;
    const complete = await resolveCollection(
      collection,
      signal,
      (count, total) =>
        setNotice(`正在加载合集目录：${count} / ${total} 个视频`)
    );
    if (signal.aborted) throw new Error('已停止');
    setCollection(complete);
    setEntries(complete.entries);
    return complete.entries;
  }
  function selectAll(filtered: boolean) {
    void run(async (signal) => {
      const all = await directory(signal);
      // 与列表渲染共用两级匹配：筛选时组级命中选整组，仅分 P 命中只选命中行；
      // 未加载分 P 的组无法判断分 P 命中，组级命中时仍放视频级惰性键（零额外请求）。
      const groups = matchGroups(all, cache.current!, filtered ? keyword : '');
      setSelected((current) => {
        const next = new Set(current);
        for (const group of groups) {
          next.delete(group.entry.bvid);
          if (!group.info) {
            next.add(group.entry.bvid);
            continue;
          }
          for (const part of group.visibleParts ?? [])
            next.add(batchPartKey(group.entry.bvid, part.cid));
        }
        return next;
      });
      setNotice(filtered ? '已选择当前筛选结果' : '已选择完整目标范围');
    });
  }
  type PreparedTarget = {
    key: string;
    entry: CollectionEntry;
    info: VideoInfo;
    part: VideoPart;
  };

  /**
   * 处理所选：显式选中项 + 视频级惰性键（此时才补 view）逐个解析可播放轨道并建草稿；
   * 元数据门控失败立即停止整批，单项失败记录到 failures 供重试。
   */
  function prepare() {
    void run(async (signal) => {
      const prefs = { ...preferences };
      // 已有分 P 信息的显式选中项。
      const direct: PreparedTarget[] = [];
      for (const row of rows) {
        if (selected.has(row.key)) {
          direct.push({
            key: row.key,
            entry: row.entry,
            info: row.video,
            part: row.part,
          });
        }
      }
      // 仅以视频级惰性键选中、尚无分 P 信息的条目：此时才补 view 请求。
      const lazy = displayed.filter(
        (entry) => !cache.current![entry.bvid] && selected.has(entry.bvid)
      );
      const root = outputDirectory || (await getDownloadsDirectory());
      const output =
        collection || video.parts.length > 1
          ? await getBatchOutputDirectory(
              root,
              collection?.title || video.title
            )
          : root;
      let done = 0,
        failed = 0,
        total = direct.length + lazy.length;
      let stoppedReason = '';
      const succeeded: PreparedTarget[] = [];
      const progress = (label: string) =>
        setNotice(
          `处理中 ${done} / ${total} · 成功 ${prepared.current.size} · 失败 ${failed} · ${label}`
        );
      const processOne = async (target: PreparedTarget) => {
        if (prepared.current.has(target.key)) {
          succeeded.push(target);
          return;
        }
        try {
          const playable = await resolvePlayablePart({
            video: target.info,
            part: target.part,
            signal,
            includeSubtitles: true,
            allowEmptyVideo: true,
          });
          if (signal.aborted) return;
          prepared.current.set(
            target.key,
            await applyCompanionDefaults(
              await createDownloadDraft(
                playable,
                prefs,
                output,
                batchOutputFilename(
                  target.entry.order,
                  target.info.title,
                  target.part.page,
                  target.part.title,
                  target.info.parts.length > 1
                ),
                collection
                  ? `${collection.title} · ${target.entry.section} · ${target.entry.order}`
                  : undefined
              ),
              companions
            )
          );
          setFailures((current) => {
            const next = { ...current };
            delete next[target.key];
            return next;
          });
          succeeded.push(target);
        } catch (reason) {
          if (signal.aborted) return;
          setFailures((current) => ({
            ...current,
            [target.key]: getErrorMessage(reason),
          }));
          if (isMetadataBlockedError(reason)) {
            stoppedReason = getErrorMessage(reason);
            return;
          }
          failed++;
        }
      };
      for (const target of direct) {
        if (signal.aborted || stoppedReason) break;
        progress(`${target.info.title} P${target.part.page}`);
        await processOne(target);
        done++;
      }
      for (const entry of lazy) {
        if (signal.aborted || stoppedReason) break;
        progress(`读取分 P · ${entry.title}`);
        try {
          const info = await loadVideo(entry, signal);
          if (signal.aborted) break;
          const expanded: PreparedTarget[] = info.parts.map((part) => ({
            key: batchPartKey(entry.bvid, part.cid),
            entry,
            info,
            part,
          }));
          total += expanded.length - 1;
          for (const target of expanded) {
            if (signal.aborted || stoppedReason) break;
            progress(`${info.title} P${target.part.page}`);
            await processOne(target);
            done++;
          }
        } catch (reason) {
          if (signal.aborted) break;
          setFailures((current) => ({
            ...current,
            [entry.bvid]: getErrorMessage(reason),
          }));
          if (isMetadataBlockedError(reason)) {
            stoppedReason = getErrorMessage(reason);
          } else {
            failed++;
          }
          done++;
        }
      }
      if (!mounted.current) return;
      // Keep prepared results intact on storage failure; retry does not request them again.
      const ids = succeeded.length
        ? await onAdd(
            succeeded.map((target) => prepared.current.get(target.key)!)
          )
        : [];
      const addedKeys = new Set(succeeded.map((t) => t.key));
      succeeded.forEach((target) => prepared.current.delete(target.key));
      setSelected(
        (current) => new Set([...current].filter((key) => !addedKeys.has(key)))
      );
      const remaining = Math.max(total - done, 0);
      setNotice(
        `${signal.aborted || stoppedReason ? '已停止，' : ''}已添加或定位 ${
          ids.length
        } 项，${failed} 项失败，${remaining} 项未处理`
      );
      if (stoppedReason) setError(stoppedReason);
      if (ids.length) onAdded(ids);
    });
  }
  useEffect(() => {
    if (!video.collection && video.parts.length === 1 && !autoStarted.current) {
      autoStarted.current = true;
      prepare();
    }
  }, []);

  return (
    <div className="source-picker">
      <div className="section-heading">
        <div>
          <h3>{collection?.title || video.title}</h3>
          {video.collectionError ? <p>{video.collectionError}</p> : null}
        </div>
        <Tooltip content="添加其他视频">
          <button
            type="button"
            className="close-button dialog-back"
            aria-label="添加其他视频"
            disabled={busy}
            onClick={onBack}
          >
            <ArrowLeft size={18} />
          </button>
        </Tooltip>
      </div>
      {(collection || video.parts.length > 1) && (
        <>
          <div className="batch-toolbar">
            <Input
              aria-label="搜索视频或分 P"
              placeholder={
                collection ? '搜索视频标题、章节或分 P' : '搜索分 P 标题或序号'
              }
              value={search}
              disabled={busy}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button disabled={busy} onClick={() => selectAll(false)}>
              全选{collection ? '合集' : '分 P'}
            </Button>
            {search && (
              <Button disabled={busy} onClick={() => selectAll(true)}>
                选择筛选结果
              </Button>
            )}
            <Button
              variant="text"
              disabled={busy}
              onClick={() => setSelected(new Set())}
            >
              清空
            </Button>
          </div>
          {collection && !collection.complete && (
            <p className="batch-notice">
              目录未完整加载，已发现 {entries.length} 个视频。
              <Button
                variant="text"
                disabled={busy}
                onClick={() =>
                  void run(async (signal) => {
                    await directory(signal);
                  })
                }
              >
                加载完整列表
              </Button>
            </p>
          )}
          <div className="batch-list" ref={listRef}>
            {filteredGroups.length ? (
              filteredGroups.map((group) => (
                <BatchVideoGroup
                  key={group.entry.bvid}
                  entry={group.entry}
                  info={group.info}
                  visibleParts={group.visibleParts}
                  partMatchOnly={!group.groupMatched}
                  highlight={keyword}
                  isCurrentVideo={group.entry.bvid === video.bvid}
                  initialPartCid={video.initialPartCid}
                  selected={selected}
                  busy={busy}
                  failureMessage={failures[group.entry.bvid]}
                  onToggleEntry={(checked) => toggleGroup(group, checked)}
                  onLoadEntry={(target) =>
                    void run(async (signal) => {
                      await loadVideo(target, signal);
                    })
                  }
                  onTogglePart={(key, checked) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      checked ? next.add(key) : next.delete(key);
                      return next;
                    })
                  }
                />
              ))
            ) : (
              <p className="batch-empty">
                没有匹配「{search.trim()}」的视频或分 P
              </p>
            )}
          </div>
        </>
      )}
      <div className="batch-toolbar">
        {(collection || video.parts.length > 1) && (
          <div className="batch-output">
            <span className="batch-output-label">保存到</span>
            <span
              className="batch-output-path"
              title={targetDirectory ?? outputDirectory ?? undefined}
            >
              {targetDirectory ?? outputDirectory ?? '正在读取默认目录'}
            </span>
            <Button
              size="sm"
              disabled={busy}
              aria-label="更改保存目录"
              icon={<FolderOpen size={13} />}
              onClick={() => void chooseOutputDirectory()}
            >
              更改
            </Button>
          </div>
        )}
        <Button
          variant="primary"
          disabled={busy || !selected.size}
          onClick={prepare}
        >
          处理所选 {selected.size} 项 / 继续重试
        </Button>
        {busy && (
          <Button onClick={() => controller.current?.abort()}>停止处理</Button>
        )}
      </div>
      <p role="status" aria-live="polite">
        {notice}
      </p>
      {Object.entries(failures)
        .filter(([key]) => key.includes(':'))
        .map(([key, message]) => (
          <p className="error-state" key={key}>
            {key} · {message}
          </p>
        ))}
      {error && (
        <p className="error-state" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
