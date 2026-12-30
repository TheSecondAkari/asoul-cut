/**
 * ThemePresetGrid —— 预设主题磁贴网格。
 * 服务范围：ThemesView 容器；点击应用预设，当前选中态由“预设 id 且无已存主题激活”决定。
 */
import { themePresets } from '../../../services/themes/themePresets';
import { deriveNeutrals } from '../../utils/color';

export function ThemePresetGrid({
  activePreset,
  activeSavedId,
  busy,
  ready,
  onApply,
}: {
  activePreset: string;
  /** 正在使用“我的主题”时预设磁贴不高亮。 */
  activeSavedId: string | undefined;
  busy: boolean;
  ready: boolean;
  onApply: (presetId: string) => void;
}) {
  return (
    <div className="theme-grid">
      {themePresets.map((p) => (
        <button
          key={p.id}
          className={`theme-tile ${
            activePreset === p.id && !activeSavedId ? 'active' : ''
          }`}
          disabled={busy || !ready}
          onClick={() => onApply(p.id)}
          aria-label={`应用主题 ${p.name}`}
        >
          <div
            className="theme-art"
            style={{
              backgroundColor: deriveNeutrals(p.accent, false).tint,
              backgroundImage: p.art ? `url("${p.art}")` : 'none',
            }}
          >
            {!p.art && <span>无背景图片</span>}
          </div>
          <div className="theme-label">
            <strong>{p.name}</strong>
            <small>{p.caption}</small>
          </div>
        </button>
      ))}
    </div>
  );
}
