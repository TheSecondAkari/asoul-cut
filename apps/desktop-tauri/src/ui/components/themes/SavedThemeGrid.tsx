/**
 * SavedThemeGrid —— “我的主题”磁贴网格。
 * 服务范围：ThemesView 容器；应用已存主题或请求删除确认。
 * 卡片样式与预设主题网格（theme-grid/theme-tile）完全一致：自定义背景图
 * 异步读取为 blob URL 预览，无自定义图时回退到底层预设素材。
 * 顺序按存储顺序（最近另存的在前），应用主题只加高亮边框，不重排位置。
 */
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { themePresets } from '../../../services/themes/themePresets';
import {
  readThemeAsset,
  type SavedTheme,
} from '../../../services/themes/themes';
import { deriveNeutrals } from '../../utils/color';
import { Popconfirm } from '../common/Popconfirm';

export function SavedThemeGrid({
  saved,
  activeId,
  busy,
  onApply,
  onConfirmDelete,
}: {
  saved: SavedTheme[];
  activeId: string | undefined;
  busy: boolean;
  onApply: (id: string) => void;
  /** Popconfirm 二次确认通过后执行删除。 */
  onConfirmDelete: (id: string) => void;
}) {
  // 自定义背景图资源的 blob URL 预览，按资源路径缓存；卸载/变更时释放。
  const [artUrls, setArtUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      for (const theme of saved) {
        const asset = theme.appearance.backgroundAsset;
        if (!asset) continue;
        try {
          const url = URL.createObjectURL(await readThemeAsset(asset));
          if (cancelled) {
            URL.revokeObjectURL(url);
            continue;
          }
          created.push(url);
          next[asset] = url;
        } catch {
          /* 预览图读不到时回退到预设素材，不影响应用功能。 */
        }
      }
      if (!cancelled) setArtUrls(next);
    })();
    return () => {
      cancelled = true;
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [saved]);

  return (
    <div className="theme-grid">
      {saved.map((theme) => {
        const basePreset =
          themePresets.find((p) => p.id === theme.appearance.preset) ??
          themePresets[0];
        const artUrl = theme.appearance.backgroundAsset
          ? artUrls[theme.appearance.backgroundAsset]
          : undefined;
        return (
          <div
            className={`theme-tile saved-theme-tile${
              activeId === theme.id ? ' active' : ''
            }`}
            key={theme.id}
          >
            <button
              type="button"
              className="saved-theme-apply"
              disabled={busy}
              onClick={() => onApply(theme.id)}
              aria-label={`应用主题 ${theme.name}`}
            >
              <div
                className="theme-art"
                style={{
                  backgroundColor: deriveNeutrals(
                    theme.appearance.surfaceTint ??
                      theme.appearance.accent ??
                      basePreset.accent,
                    false
                  ).tint,
                  backgroundImage: artUrl
                    ? `url("${artUrl}")`
                    : basePreset.art
                    ? `url("${basePreset.art}")`
                    : 'none',
                }}
              >
                {!artUrl && !basePreset.art ? <span>无背景图片</span> : null}
              </div>
              <div className="theme-label">
                <strong>{theme.name}</strong>
                <small>
                  保存于 {new Date(theme.createdAt).toLocaleDateString()}
                </small>
              </div>
            </button>
            <Popconfirm
              title="删除这个主题？"
              content="当前外观会保留，主题将从“我的主题”移除。"
              okText="删除"
              placement="top"
              disabled={busy}
              onConfirm={() => onConfirmDelete(theme.id)}
            >
              <button
                type="button"
                className="saved-theme-remove"
                disabled={busy}
                aria-label={`删除主题 ${theme.name}`}
              >
                <Trash2 size={13} />
              </button>
            </Popconfirm>
          </div>
        );
      })}
    </div>
  );
}
