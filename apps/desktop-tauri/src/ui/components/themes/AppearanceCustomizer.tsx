/**
 * AppearanceCustomizer —— 主题页“自由调整”区。
 * 服务范围：ThemesView 容器；模式/图片适配/背景范围（含跟随桌面）/强调色/六个滑杆/
 * 侧栏与顶栏质感/桌面毛玻璃浓度/角色与动效开关/本地图片上传/配置导入导出。所有变更经 onChange 走 hook 事务自动保存。
 */
import { themePresets } from '../../../services/themes/themePresets';
import {
  normalizeAppearance,
  supportedAppearanceScopes,
  type Appearance,
} from '../../../services/themes/themes';
import { saveTextFile } from '../../../platform/filesystem';
import { runtime } from '../../../platform/runtime';
import { deriveNeutrals } from '../../utils/color';
import { Button } from '../common/Button';
import { Select, type SelectOption } from '../common/Select';

const MODE_OPTIONS: SelectOption[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];
const FIT_OPTIONS: SelectOption[] = [
  { value: 'cover', label: '铺满裁切' },
  { value: 'contain', label: '完整显示' },
];
const SCOPE_OPTIONS: SelectOption[] = [
  { value: 'content', label: '仅内容区' },
  { value: 'workspace', label: '内容区与侧栏' },
  { value: 'window', label: '内容区与侧栏与顶栏' },
  { value: 'desktop', label: '跟随桌面（窗口透明）' },
];

/** 滑杆定义：外观字段、中文标签、取值范围与单位。按“背景 → 内容区 → 卡片”排列，
 *  生效范围由当前背景范围决定，未生效项不渲染。 */
const RANGE_FIELDS: Array<[keyof Appearance, string, number, number, string]> =
  [
    ['art', '背景浓度', 0, 100, '%'],
    ['blur', '背景柔化', 0, 12, 'px'],
    ['position', '插画位置', 0, 100, '%'],
    ['veil', '内容区压层', 0, 100, '%'],
    ['surface', '卡片不透明度', 70, 100, '%'],
    ['radius', '卡片圆角', 0, 24, 'px'],
  ];
/** 只在有插画背景时生效的字段；跟随桌面整窗透明时插画不显示。 */
const ART_FIELDS = ['art', 'blur', 'position'];

export function AppearanceCustomizer({
  appearance,
  busy,
  ready,
  dark,
  onChange,
  onUpload,
  configError,
  onConfigError,
  onSaveAs,
  onResetPreset,
}: {
  appearance: Appearance;
  busy: boolean;
  ready: boolean;
  /** 当前是否深色外观（跟随系统时由 hook 解析），用于底色的自动派生预览。 */
  dark: boolean;
  onChange: (patch: Partial<Appearance>) => Promise<unknown> | unknown;
  onUpload: (file: File, kind: 'background' | 'mascot') => Promise<unknown>;
  /** 配置导入导出错误提示。 */
  configError: string;
  onConfigError: (message: string) => void;
  /** 打开“另存为主题”弹窗（放在自定义区头部按钮）。 */
  onSaveAs: () => void;
  /** 恢复当前预设（头部“另存为主题”左侧按钮）。 */
  onResetPreset: () => void;
}) {
  const a = appearance;
  const scopes = supportedAppearanceScopes(runtime.os);
  const preset = themePresets.find((p) => p.id === a.preset) ?? themePresets[0];
  const baseAccent = a.accent ?? preset.accent;
  /** 底色未手动指定时，取色器展示按强调色自动派生的侧栏色作为预览。 */
  const surfaceTintPreview = deriveNeutrals(baseAccent, dark).sidebar;
  /** 导出当前外观（剥离图片资源字段）为 JSON 文件。 */
  async function exportConfig() {
    const { backgroundAsset: _b, mascotAsset: _m, ...config } = a;
    try {
      await saveTextFile('asoul-theme.json', JSON.stringify(config, null, 2));
      onConfigError('');
    } catch (error) {
      onConfigError(
        error instanceof Error ? error.message : '主题配置导出失败'
      );
    }
  }

  /** 导入配置 JSON：校验大小、归一化并剥离图片字段后合并到当前外观。 */
  function importConfig(file: File) {
    if (file.size > 64 * 1024) {
      onConfigError('配置文件过大');
      return;
    }
    void file
      .text()
      .then((text) => {
        const config = normalizeAppearance(JSON.parse(text));
        delete config.backgroundAsset;
        delete config.mascotAsset;
        onConfigError('');
        return onChange({
          ...config,
          backgroundAsset: undefined,
          mascotAsset: undefined,
        });
      })
      .catch(() => onConfigError('主题配置格式无效'));
  }

  /** 跟随桌面时整窗透出壁纸，插画与压层都不参与渲染。 */
  const desktopScope = a.scope === 'desktop';
  /** 该字段在当前背景范围下是否生效：未生效直接不渲染，避免无效滑杆。 */
  function isFieldVisible(key: keyof Appearance) {
    if (desktopScope && ART_FIELDS.includes(key as string)) return false;
    if (key === 'veil') return a.scope === 'window';
    return true;
  }

  return (
    <section className="customization">
      <div className="section-heading">
        <div>
          <h3>自由调整</h3>
        </div>
        <div className="settings-actions">
          <Button disabled={busy || !ready} onClick={onResetPreset}>
            恢复预设
          </Button>
          <Button
            variant="primary"
            disabled={busy || !ready}
            onClick={onSaveAs}
          >
            另存为主题
          </Button>
        </div>
      </div>
      <fieldset className="custom-controls" disabled={!ready}>
        <label>
          外观
          <Select
            disabled={!ready}
            value={a.mode}
            options={MODE_OPTIONS}
            onChange={(nextValue) =>
              void onChange({
                mode: nextValue as Appearance['mode'],
              })
            }
          />
        </label>
        <div className="color-control">
          <span className="color-control-head">
            强调色
            {a.accent ? (
              <button
                type="button"
                className="color-reset"
                onClick={() => void onChange({ accent: undefined })}
              >
                重置
              </button>
            ) : null}
          </span>
          <input
            type="color"
            value={a.accent ?? preset.accent}
            onChange={(e) => void onChange({ accent: e.target.value })}
          />
        </div>
        <div className="color-control">
          <span className="color-control-head">
            底色（侧栏/内容区）
            {a.surfaceTint ? (
              <button
                type="button"
                className="color-reset"
                onClick={() => void onChange({ surfaceTint: undefined })}
              >
                随强调色
              </button>
            ) : null}
          </span>
          <input
            type="color"
            aria-label="底色（侧栏/内容区），缺省随强调色自动派生"
            value={a.surfaceTint ?? surfaceTintPreview}
            onChange={(e) => void onChange({ surfaceTint: e.target.value })}
          />
        </div>
        <label>
          背景范围
          <Select
            disabled={!ready}
            value={a.scope}
            options={SCOPE_OPTIONS.filter((option) =>
              scopes.includes(option.value as Appearance['scope'])
            )}
            onChange={(nextValue) =>
              void onChange({
                scope: nextValue as Appearance['scope'],
              })
            }
          />
        </label>
        {!desktopScope && (
          <label>
            图片适配
            <Select
              disabled={!ready}
              value={a.fit}
              options={FIT_OPTIONS}
              onChange={(nextValue) =>
                void onChange({ fit: nextValue as Appearance['fit'] })
              }
            />
          </label>
        )}
        {RANGE_FIELDS.filter(([key]) => isFieldVisible(key)).map(
          ([key, label, min, max, unit]) => (
            <label key={key}>
              {label}
              <output>
                {String(a[key])}
                {unit}
              </output>
              <input
                type="range"
                min={min}
                max={max}
                value={Number(a[key])}
                onChange={(e) =>
                  void onChange({ [key]: Number(e.target.value) })
                }
              />
            </label>
          )
        )}
      </fieldset>
      {(a.scope === 'workspace' || a.scope === 'window') && (
        <fieldset className="texture-appearance" disabled={!ready}>
          <legend>侧栏质感</legend>
          <div className="custom-controls">
            <label>
              侧栏不透明度<output>{a.sidebarOpacity}%</output>
              <input
                aria-label="侧栏不透明度"
                type="range"
                min="0"
                max="100"
                value={a.sidebarOpacity}
                onChange={(e) =>
                  void onChange({ sidebarOpacity: Number(e.target.value) })
                }
              />
            </label>
            <label>
              侧栏背景模糊<output>{a.sidebarBlur}px</output>
              <input
                aria-label="侧栏背景模糊"
                type="range"
                min="0"
                max="30"
                value={a.sidebarBlur}
                onChange={(e) =>
                  void onChange({ sidebarBlur: Number(e.target.value) })
                }
              />
            </label>
          </div>
        </fieldset>
      )}
      {a.scope === 'window' && (
        <fieldset className="texture-appearance" disabled={!ready}>
          <legend>顶栏质感</legend>
          <div className="custom-controls">
            <label>
              顶栏不透明度<output>{a.titlebarOpacity}%</output>
              <input
                aria-label="顶栏不透明度"
                type="range"
                min="0"
                max="100"
                value={a.titlebarOpacity}
                onChange={(e) =>
                  void onChange({ titlebarOpacity: Number(e.target.value) })
                }
              />
            </label>
            <label>
              顶栏背景模糊<output>{a.titlebarBlur}px</output>
              <input
                aria-label="顶栏背景模糊"
                type="range"
                min="0"
                max="30"
                value={a.titlebarBlur}
                onChange={(e) =>
                  void onChange({ titlebarBlur: Number(e.target.value) })
                }
              />
            </label>
          </div>
        </fieldset>
      )}
      {desktopScope && (
        <fieldset className="texture-appearance" disabled={!ready}>
          <legend>桌面透出</legend>
          <div className="custom-controls">
            <label>
              毛玻璃浓度<output>{a.glass}%</output>
              <input
                aria-label="毛玻璃浓度"
                type="range"
                min="0"
                max="100"
                value={a.glass}
                onChange={(e) =>
                  void onChange({ glass: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <p className="muted">
            0% 为完全透明（壁纸清晰、不做磨砂），数值越大磨砂着色越浓。
          </p>
        </fieldset>
      )}
      <fieldset className="custom-bottom" disabled={busy || !ready}>
        <label>
          <input
            type="checkbox"
            checked={a.mascot}
            onChange={(e) => void onChange({ mascot: e.target.checked })}
          />
          显示侧栏角色
        </label>
        <label>
          <input
            type="checkbox"
            checked={a.motion}
            onChange={(e) => void onChange({ motion: e.target.checked })}
          />
          轻量动效
        </label>
        {(['background', 'mascot'] as const).map((kind) => (
          <label className="secondary-button upload-button" key={kind}>
            选择本地{kind === 'background' ? '背景' : '角色'}
            <input
              type="file"
              className="file-input"
              accept="image/png,image/jpeg,image/webp"
              aria-label={`选择本地${kind === 'background' ? '背景' : '角色'}`}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onUpload(file, kind);
                e.target.value = '';
              }}
            />
          </label>
        ))}
        <Button variant="text" onClick={() => void exportConfig()}>
          导出配置
        </Button>
        <label className="text-button upload-button">
          导入配置
          <input
            type="file"
            className="file-input"
            accept=".json,application/json"
            aria-label="导入主题配置"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              importConfig(file);
            }}
          />
        </label>
      </fieldset>
      <p className="muted">
        本地图片将复制并保存在应用资源目录。配置导入导出不包含图片。
      </p>
      {configError && (
        <p className="error-state" role="alert">
          {configError}
        </p>
      )}
    </section>
  );
}
