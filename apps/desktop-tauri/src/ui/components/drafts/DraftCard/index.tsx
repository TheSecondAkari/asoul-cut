/**
 * DraftCard —— 待下载草稿卡片容器。
 * 服务范围：TaskCenter 的“待下载”列表（components/tasks/DraftSection）。
 * 职责：持有轨道刷新校验状态（loading/boundaries/verified）、草稿编辑事务封装；
 * 子组件 DraftTrackOptions/DraftClipOptions 只做展示与回调；文件名与保存目录在本组件内联编辑。
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Download, Eye, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import { Spin } from '../../common/Spin';
import { Tooltip } from '../../common/Tooltip';
import { getMediaTrackKey } from '../../../../services/bilibili/bilibili';
import {
  draftError,
  refreshDraft,
  draftBoundaries,
  safeCatalog,
  type DownloadDraft,
} from '../../../../services/tasks/downloadDrafts';
import type { ClipBoundaryOptions } from '../../../../services/media/sidx';
import {
  chooseDirectory,
  getErrorMessage,
} from '../../../../services/settings/directoryBrowser';
import { DraftTrackOptions } from '../DraftTrackOptions';
import { DraftClipOptions } from '../DraftClipOptions';
import { clipRangeSuffix } from '../../../../services/export/outputNaming';
import { openBilibiliVideo } from '../../../../platform/shell';
import { CoverImage } from '../../common/CoverImage';
import './index.css';

/**
 * 会话内轨道校验缓存：切页会卸载整个 TaskCenter，在「待下载/进行中」分区间
 * 切换也会卸载 DraftSection，而已读取的关键帧边界只存在卡片本地 state，
 * 回来后切片卡片被迫重新联网读取。按 草稿+视频轨道+切片配置+登录身份 缓存
 * 最近一次校验结果，重挂载即恢复。仅内存态、不落盘：应用重启后 B 站签名地址
 * 已失效，仍保持「恢复卡片离线、显式刷新后才联网」的既有策略。
 */
type DraftVerificationCacheEntry = {
  boundaries?: ClipBoundaryOptions;
};
const draftVerificationCache = new Map<string, DraftVerificationCacheEntry>();

function verificationCacheKey(
  draft: DownloadDraft,
  identityVersion: number
): string {
  return [
    draft.id,
    draft.qualityKey,
    draft.scope,
    draft.outputKind,
    identityVersion,
  ].join('|');
}

export function DraftCard({
  draft,
  selected,
  disabled,
  starting,
  removing,
  identityVersion,
  startError,
  onSelect,
  onEdit,
  onStart,
  onRemove,
}: {
  draft: DownloadDraft;
  selected: boolean;
  disabled: boolean;
  /** 本次开始下载实际触发了这张卡片；仅它显示创建任务的 loading。 */
  starting: boolean;
  /** 这张卡片正在被删除；只锁本卡，避免整页闪动。 */
  removing: boolean;
  identityVersion: number;
  startError?: string;
  onSelect: () => void;
  onEdit: (draft: Partial<DownloadDraft> & { id: string }) => Promise<void>;
  onStart: () => void;
  onRemove: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // 重挂载（切页/切分区）时从会话缓存恢复，避免已读取的关键帧要求用户再读一次。
  const [boundaries, setBoundaries] = useState<ClipBoundaryOptions | undefined>(
    () =>
      draftVerificationCache.get(verificationCacheKey(draft, identityVersion))
        ?.boundaries
  );
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [verified, setVerified] = useState(() =>
    draftVerificationCache.has(verificationCacheKey(draft, identityVersion))
  );
  // 文件名是高频编辑字段，走本地 state + 失焦提交，避免每次键入触发持久化与全局锁
  const [filename, setFilename] = useState(draft.outputFilename);
  useEffect(() => setFilename(draft.outputFilename), [draft.outputFilename]);
  // 切片文件名会自动追加实际区间，这里提前展示，随开始/结束时间联动。
  const rangeHint =
    draft.scope === 'clip'
      ? clipRangeSuffix(Number(draft.start), Number(draft.end))
      : undefined;
  const current = useRef(draft);
  current.current = draft;

  /** 子组件统一编辑入口：清空本地错误后走持久化回调，失败落到卡片错误行。 */
  async function edit(patch: Partial<DownloadDraft>) {
    setError('');
    try {
      await onEdit({ id: draft.id, ...patch });
    } catch (reason) {
      setError(getErrorMessage(reason));
    }
  }

  // 画质/模式/产物类型变化或显式刷新时重新校验轨道；恢复出的卡片在首次编辑/刷新前保持离线。
  const verificationSignature = [
    draft.qualityKey,
    draft.scope,
    draft.outputKind,
    identityVersion,
    refreshVersion,
  ].join('|');
  const previousSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    // 挂载（含 React StrictMode 的二次执行）时不重置：state 已按当前配置从
    // 会话缓存初始化，无条件清空会让切页回来的恢复失效；仅依赖真正变化时才
    // 重置并重新校验。
    const previousSignature = previousSignatureRef.current;
    previousSignatureRef.current = verificationSignature;
    if (
      previousSignature === null ||
      previousSignature === verificationSignature
    ) {
      return;
    }
    setBoundaries(undefined);
    setVerified(false);
    setError('');
    setLoading(false);
    // Restored cards stay offline until explicitly edited/refreshed.
    if (!refreshVersion) return;
    const controller = new AbortController();
    setLoading(true);
    const snapshot = current.current;
    const cacheKey = verificationCacheKey(snapshot, identityVersion);
    void (async () => {
      const playable = await refreshDraft(snapshot, controller.signal);
      if (controller.signal.aborted) return;
      const catalog = safeCatalog(playable);
      // 本次字幕清单拉取失败（如 B 站风控 412）时保留旧清单，避免把附带字幕
      // 勾选框打没；清单不含签名 URL，开始下载时会重新解析最新地址。
      if (playable.subtitleError && snapshot.catalog.subtitles.length) {
        catalog.subtitles = snapshot.catalog.subtitles;
      }
      await onEdit({ id: draft.id, catalog });
      const points =
        snapshot.scope === 'clip' && snapshot.outputKind === 'video'
          ? await draftBoundaries(snapshot, playable, controller.signal)
          : undefined;
      if (controller.signal.aborted) return;
      setBoundaries(points);
      setVerified(true);
      // 写入会话缓存：切页/切分区卸载后再回来可直接恢复，无需重新联网读取。
      draftVerificationCache.set(cacheKey, { boundaries: points });
      if (playable.subtitleError) setError(playable.subtitleError);
    })()
      .catch((reason) => {
        if (controller.signal.aborted) return;
        // 校验失败时剔除缓存，避免重挂载后把失效信息当成已校验状态恢复。
        draftVerificationCache.delete(cacheKey);
        setError(getErrorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    draft.qualityKey,
    draft.scope,
    draft.outputKind,
    identityVersion,
    refreshVersion,
    verificationSignature,
  ]);

  const audio = draft.catalog.audioTracks.find(
    (a) => getMediaTrackKey({ ...a, urls: [] }) === draft.audioKey
  );
  const extension =
    draft.outputKind === 'video'
      ? 'mp4'
      : draft.outputKind === 'subtitle'
      ? 'srt'
      : draft.outputKind === 'danmaku'
      ? 'xml'
      : audio?.codecFamily === 'flac'
      ? 'flac'
      : 'm4a';
  const issue = startError || error || draftError(draft);
  const locked = disabled || starting || removing || loading;
  const requestRefresh = () => setRefreshVersion((v) => v + 1);
  /**
   * 在系统默认浏览器打开原视频对应分 P：切片草稿带起始秒数（B 站 t 参数），
   * 用于核对内容与切片位置。界面内不再嵌入官方播放器，主窗口不加载第三方文档。
   */
  function openPreview() {
    const startSeconds =
      draft.scope === 'clip' && draft.start ? Number(draft.start) : undefined;
    void openBilibiliVideo(
      `https://www.bilibili.com/video/${draft.video.bvid}?p=${draft.part.page}`,
      startSeconds
    ).catch((reason) => setError(getErrorMessage(reason)));
  }
  // 视频切片但关键帧尚未读取时，整张卡片成为读取入口（恢复卡片首切到该模式的场景）
  const keyframesLoadable =
    draft.scope === 'clip' &&
    draft.outputKind === 'video' &&
    !boundaries &&
    !loading;

  /**
   * 卡片处于“信息失效待重新读取”状态时，整卡（含勾选框）都是读取入口：
   * 仅删除按钮例外；勾选框点击阻止默认勾选，避免选中一个尚未就绪的卡片。
   */
  function handleCardClick(event: MouseEvent<HTMLElement>) {
    if (!keyframesLoadable) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-no-refresh]')) return;
    if (target.closest('input[type="checkbox"]')) event.preventDefault();
    requestRefresh();
  }

  return (
    <article
      className={`draft-card${
        keyframesLoadable ? ' draft-card--loadable' : ''
      }`}
      id={`draft-${draft.id}`}
      onClick={handleCardClick}
    >
      <Spin
        spinning={loading || starting}
        size={26}
        overlayClassName="draft-loading-overlay"
        tip={
          starting
            ? '正在创建下载任务…'
            : `正在读取${
                draft.outputKind === 'subtitle'
                  ? '字幕'
                  : draft.outputKind === 'danmaku'
                  ? '分 P 信息'
                  : '轨道与关键帧'
              }…`
        }
      >
        <div className="draft-top">
          <input
            type="checkbox"
            checked={selected}
            onChange={onSelect}
            disabled={disabled}
            aria-label={`选择 ${draft.video.title} P${draft.part.page} ${draft.part.title}`}
          />
          <CoverImage
            className="draft-cover"
            source={draft.video.coverUrl}
            alt=""
          />
          <div className="draft-meta">
            <h3 title={draft.video.title}>{draft.video.title}</h3>
            <p>
              {draft.video.owner.name} · {draft.video.bvid} ·{' '}
              <span className="part-badge">P{draft.part.page}</span>
              {draft.part.title && draft.part.title !== draft.video.title && (
                <>
                  {' '}
                  ·{' '}
                  <span className="part-title" title={draft.part.title}>
                    {draft.part.title}
                  </span>
                </>
              )}{' '}
              · {Math.floor(draft.part.durationSeconds / 60)}:
              {String(Math.floor(draft.part.durationSeconds % 60)).padStart(
                2,
                '0'
              )}
            </p>
            {draft.sourceLabel && <small>{draft.sourceLabel}</small>}
          </div>
          <Tooltip
            content={verified ? '已校验轨道，点击重新校验' : '刷新可用轨道'}
          >
            <button
              type="button"
              className="icon-button"
              data-no-refresh
              disabled={locked}
              aria-label="刷新可用轨道"
              onClick={requestRefresh}
            >
              <RefreshCw size={16} />
            </button>
          </Tooltip>
          <button
            type="button"
            className="icon-button"
            disabled={locked}
            aria-label="在浏览器中打开原视频"
            onClick={openPreview}
          >
            <Eye size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={locked || Boolean(draftError(draft))}
            aria-label="开始下载"
            onClick={onStart}
          >
            <Download size={16} />
          </button>
          <button
            type="button"
            className="icon-button danger"
            data-no-refresh
            disabled={locked}
            aria-label="删除待下载"
            onClick={onRemove}
          >
            <Trash2 size={16} />
          </button>
        </div>
        {/* 编辑区只跟随本地轨道校验状态；全局持久化锁只禁用提交类动作，
          避免每次写入时 fieldset 短暂 disabled 导致输入失焦、弹层闪烁 */}
        <DraftTrackOptions
          draft={draft}
          loading={loading}
          onEdit={edit}
          onRequestRefresh={requestRefresh}
        />
        {draft.scope === 'clip' && (
          <DraftClipOptions
            draft={draft}
            loading={loading}
            boundaries={boundaries}
            onEdit={edit}
          />
        )}
        <div className="draft-fields">
          <label className="draft-field">
            <span>文件</span>
            <Input
              className="draft-filename-input"
              aria-label="文件名"
              disabled={locked}
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              onBlur={() => {
                if (filename !== draft.outputFilename)
                  void edit({ outputFilename: filename });
              }}
            />
            <span className="draft-field-ext">
              {rangeHint && <span>{rangeHint}</span>}.{extension}
              {draft.outputKind === 'danmaku' ? ' + .ass' : ''}
            </span>
          </label>
          <div className="draft-field">
            <span>目录</span>
            <span className="draft-field-path" title={draft.outputDirectory}>
              {draft.outputDirectory}
            </span>
            <Button
              className="draft-field-dir"
              disabled={locked}
              aria-label="选择保存目录"
              icon={<FolderOpen size={14} />}
              onClick={() => {
                void chooseDirectory()
                  .then((directory) => {
                    if (directory)
                      return edit({ outputDirectory: directory.path });
                  })
                  .catch((reason) => setError(getErrorMessage(reason)));
              }}
            />
          </div>
        </div>
      </Spin>
      {issue && (
        <p className="draft-error" role="alert">
          {issue}
        </p>
      )}
    </article>
  );
}
