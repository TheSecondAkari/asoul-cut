/**
 * 主题状态与持久化事务 hook。
 * 服务范围：App 顶层持有并传入 ThemesView；串行事务队列保证“先预览后落盘”，
 * 保存失败回滚并清理孤立图片资源。CSS 变量/背景图副作用在 utils/themeDom。
 */
import { useEffect, useRef, useState } from 'react';
import { themePresets } from '../../services/themes/themePresets';
import {
  cleanupThemeAssets,
  cloneThemeAssets,
  defaultAppearance,
  importThemeImage,
  loadThemeState,
  normalizeAppearance,
  saveThemeState,
  type Appearance,
  type ThemeState,
} from '../../services/themes/themes';
import {
  applyThemeVariables,
  mountThemeAssets,
  type ThemePreset,
} from '../utils/themeDom';
import { setWindowBackdrop } from '../../platform/window';
import { runtime } from '../../platform/runtime';

export function useThemes() {
  const [state, setState] = useState<ThemeState>({
    current: { ...defaultAppearance },
    saved: [],
  });
  const current = useRef(state);
  const queue = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  // 非静默事务的在途计数：滑杆拖动等高频静默改动不翻转 busy，
  // 静默/非静默事务混排时仍能准确反映离散操作（应用/上传/删除）的忙态。
  const busyDepth = useRef(0);
  const [error, setError] = useState('');
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches
  );
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(media.matches);
    media.addEventListener('change', change);
    void loadThemeState()
      .then((value) => {
        current.current = value;
        setState(value);
        setReady(true);
      })
      .catch((e) => setError(e.message));
    return () => media.removeEventListener('change', change);
  }, []);
  const appearance = state.current;
  const preset: ThemePreset = themePresets.find(
    (p) => p.id === appearance.preset
  )!;
  const dark =
    appearance.mode === 'dark' || (appearance.mode === 'system' && systemDark);
  useEffect(() => {
    applyThemeVariables(appearance, preset, dark);
  }, [appearance, preset, dark]);
  useEffect(
    () => mountThemeAssets(appearance, preset, setError),
    [
      appearance.backgroundAsset,
      appearance.mascotAsset,
      appearance.mascot,
      preset,
    ]
  );
  // 跟随桌面：由系统合成器提供窗口背衬（可调浓度的 Acrylic），其余范围清除。
  useEffect(() => {
    if (runtime.os !== 'Windows') return;
    const desktop = appearance.scope === 'desktop';
    void setWindowBackdrop(
      desktop ? 'acrylic' : 'none',
      dark ? '#101618' : '#ffffff',
      Math.round((appearance.glass / 100) * 255)
    ).catch((e) =>
      setError(e instanceof Error ? e.message : '窗口透出设置失败')
    );
  }, [appearance.scope, appearance.glass, dark]);

  /**
   * 串行化主题写操作：先保存再切换 state，失败回滚当前快照并清理新图片。
   * silent 用于滑杆/颜色等高频编辑：即时预览照常、落盘照常排队，但不翻转
   * busy，避免拖动期间全页控件反复禁用、主题卡片删除钮包裹层切换引发回流。
   */
  async function transact(
    action: (value: ThemeState) => Promise<ThemeState> | ThemeState,
    options: { silent?: boolean } = {}
  ) {
    if (!ready) return;
    const silent = options.silent ?? false;
    if (!silent) {
      busyDepth.current += 1;
      setBusy(true);
    }
    setError('');
    const operation = queue.current
      .catch(() => undefined)
      .then(async () => {
        const previous = current.current;
        const next = await action(previous);
        try {
          await saveThemeState(next);
        } catch (error) {
          await cleanupThemeAssets(next, previous).catch(() => undefined);
          throw error;
        }
        current.current = next;
        if (queue.current === operation) setState(next);
        await cleanupThemeAssets(previous, next);
      });
    queue.current = operation;
    try {
      await operation;
      return true;
    } catch (error) {
      if (queue.current === operation) setState(current.current);
      setError(error instanceof Error ? error.message : '主题保存失败');
      return false;
    } finally {
      if (!silent) {
        busyDepth.current = Math.max(0, busyDepth.current - 1);
        setBusy(busyDepth.current > 0);
      }
    }
  }
  function change(patch: Partial<Appearance>) {
    if (!ready) return Promise.resolve(false);
    // Preview slider/color changes immediately; persistence remains ordered.
    // 高频编辑走静默事务，busy 不参与（避免拖动时 UI 抖动）。
    setState((value) => ({
      ...value,
      activeId: undefined,
      custom: true,
      current: normalizeAppearance({ ...value.current, ...patch }),
    }));
    return transact(
      (value) => ({
        ...value,
        activeId: undefined,
        custom: true,
        current: normalizeAppearance({ ...value.current, ...patch }),
      }),
      { silent: true }
    );
  }
  function applyPreset(id: string) {
    return transact((value) => {
      // 每套预设自带默认外观（preset/*.json）；浅深色跟随用户当前选择，
      // 配置里的 mode 只是导出时的快照。
      const preset = themePresets.find((p) => p.id === id);
      return {
        ...value,
        activeId: undefined,
        custom: false,
        current: normalizeAppearance({
          ...defaultAppearance,
          ...preset?.defaults,
          preset: id,
          mode: value.current.mode,
        }),
      };
    });
  }
  function upload(file: File, kind: 'background' | 'mascot') {
    return transact(async (value) => {
      const asset = await importThemeImage(file, kind);
      const next = {
        ...value,
        activeId: undefined,
        custom: true,
        current: {
          ...value.current,
          [kind === 'background' ? 'backgroundAsset' : 'mascotAsset']: asset,
          ...(kind === 'mascot' ? { mascot: true } : {}),
        },
      };
      return next;
    });
  }
  function saveAs(name: string) {
    return transact(async (value) => {
      if (!name.trim() || name.trim().length > 60)
        throw new Error('主题名称需要 1–60 个字符');
      const id = crypto.randomUUID(),
        now = new Date().toISOString();
      const appearance = await cloneThemeAssets(value.current, id);
      const next = {
        current: appearance,
        activeId: id,
        saved: [
          { id, name: name.trim(), createdAt: now, usedAt: now, appearance },
          ...value.saved,
        ],
      };
      return next;
    });
  }
  function applySaved(id: string) {
    return transact((value) => {
      const theme = value.saved.find((t) => t.id === id);
      if (!theme) throw new Error('主题已删除');
      return {
        current: theme.appearance,
        activeId: id,
        saved: value.saved.map((t) =>
          t.id === id ? { ...t, usedAt: new Date().toISOString() } : t
        ),
      };
    });
  }
  function removeSaved(id: string) {
    return transact(async (value) => {
      const usingAssets = [
        value.current.backgroundAsset,
        value.current.mascotAsset,
      ].some((a) => a?.startsWith(`${id}/`));
      const appearance = usingAssets
        ? await cloneThemeAssets(value.current, crypto.randomUUID())
        : value.current;
      const next = {
        current: appearance,
        activeId: value.activeId === id ? undefined : value.activeId,
        custom: value.activeId === id || value.custom,
        saved: value.saved.filter((t) => t.id !== id),
      };
      return next;
    });
  }
  return {
    state,
    ready,
    busy,
    error,
    dark,
    change,
    applyPreset,
    upload,
    saveAs,
    applySaved,
    removeSaved,
    name:
      state.saved.find((t) => t.id === state.activeId)?.name ??
      (state.custom ||
      appearance.backgroundAsset ||
      appearance.mascotAsset ||
      appearance.accent ||
      appearance.surfaceTint
        ? '未保存自定义'
        : preset.name),
  };
}
