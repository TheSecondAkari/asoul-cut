/**
 * ThemesView —— “外观与主题”页容器。
 * 服务范围：App 主视图（activeView === 'themes'）。
 * 职责：另存弹窗的本地开关状态、配置导入导出错误状态；预设网格、已存网格、
 * 自由调整区与弹窗分别下沉到同目录子组件。删除主题的二次确认内联在
 * 已存主题磁贴的 Popconfirm 中。
 */
import { useState } from 'react';
import type { useThemes } from '../../../hooks/useThemes';
import { ThemePresetGrid } from '../ThemePresetGrid';
import { SavedThemeGrid } from '../SavedThemeGrid';
import { AppearanceCustomizer } from '../AppearanceCustomizer';
import { SaveThemeDialog } from '../SaveThemeDialog';
import './index.css';

export function ThemesView({
  themes,
}: {
  themes: ReturnType<typeof useThemes>;
}) {
  const [name, setName] = useState('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [configError, setConfigError] = useState('');
  const a = themes.state.current;

  return (
    <div className="theme-view">
      <h3 className="theme-heading">预设主题</h3>
      <ThemePresetGrid
        activePreset={a.preset}
        activeSavedId={themes.state.activeId}
        busy={themes.busy}
        ready={themes.ready}
        onApply={(id) => void themes.applyPreset(id)}
      />
      {themes.state.saved.length ? (
        <>
          <h3 className="theme-heading">我的主题</h3>
          <SavedThemeGrid
            saved={themes.state.saved}
            activeId={themes.state.activeId}
            busy={themes.busy}
            onApply={(id) => void themes.applySaved(id)}
            onConfirmDelete={(id) => void themes.removeSaved(id)}
          />
        </>
      ) : null}
      <AppearanceCustomizer
        appearance={a}
        busy={themes.busy}
        ready={themes.ready}
        dark={themes.dark}
        onChange={themes.change}
        onUpload={themes.upload}
        configError={configError}
        onConfigError={setConfigError}
        onSaveAs={() => setSaveOpen(true)}
        onResetPreset={() => void themes.applyPreset(a.preset)}
      />
      {themes.error && (
        <p className="error-state" role="alert">
          {themes.error}
        </p>
      )}
      <SaveThemeDialog
        open={saveOpen}
        name={name}
        busy={themes.busy}
        error={themes.error}
        onNameChange={setName}
        onClose={() => setSaveOpen(false)}
        onConfirm={() =>
          void themes.saveAs(name).then((ok) => {
            if (ok) {
              setSaveOpen(false);
              setName('');
            }
          })
        }
      />
    </div>
  );
}
