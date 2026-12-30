/**
 * useUpdateCheck —— 版本更新检查的 React 集成。
 * 服务范围：启动后按 5 天门控自动检查（失败静默）、设置页手动检查的
 * 状态反馈、更新通知弹窗开合、按 knownVersion 计算红点。具体清单拉取
 * 与状态持久化下沉到 services/updateCheck。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  currentAppVersion,
  fetchUpdateManifest,
  isNewerVersion,
  isUpdateCheckDue,
  loadUpdateCheckState,
  saveUpdateCheckState,
  type UpdateCheckState,
  type UpdateManifest,
} from '../../services/updates/updateCheck';

/** 手动检查后的行内状态（自动检查不展示）。 */
export type ManualCheckStatus = {
  kind: 'latest' | 'error';
  text: string;
};

export type UseUpdateCheck = {
  currentVersion: string;
  /** 最近一次拉到的、版本号高于当前的清单；无更新时为 null。 */
  manifest: UpdateManifest | null;
  checking: boolean;
  /** 设置导航红点：有未知晓的新版本。 */
  hasUpdateBadge: boolean;
  /** 更新通知弹窗是否打开。 */
  noticeOpen: boolean;
  manualStatus: ManualCheckStatus | null;
  checkNow: () => Promise<void>;
  /** 关闭通知（"以后再说"）：同时把该版本记为已知晓。 */
  closeNotice: () => void;
  /** 进入设置页时调用：清除红点并关闭通知。 */
  acknowledgeUpdate: () => void;
};

export function useUpdateCheck(): UseUpdateCheck {
  const currentVersion = currentAppVersion();
  const [state, setState] = useState<UpdateCheckState>({
    lastCheckedAt: null,
    knownVersion: null,
  });
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [checking, setChecking] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [manualStatus, setManualStatus] = useState<ManualCheckStatus | null>(
    null
  );
  // 异步回调里始终读最新状态，避免闭包里的 state 过期覆盖 knownVersion。
  const stateRef = useRef(state);
  const checkingRef = useRef(false);
  // StrictMode 下 effect 会执行两次，用 ref 保证只调度一次自动检查。
  const autoScheduled = useRef(false);
  // 本地状态加载完成前不落盘，避免默认值覆盖存储中的真实记录。
  const stateHydrated = useRef(false);
  // 本次启动用户是否已进入过设置页：检查完成前就进去了则不再弹窗/红点。
  const settingsEntered = useRef(false);

  const commitState = useCallback((next: UpdateCheckState): void => {
    stateRef.current = next;
    setState(next);
  }, []);

  const acknowledgeUpdate = useCallback(() => {
    settingsEntered.current = true;
    setNoticeOpen(false);
    const current = manifest;
    if (!current || stateRef.current.knownVersion === current.version) return;
    commitState({ ...stateRef.current, knownVersion: current.version });
  }, [commitState, manifest]);

  /**
   * 执行一次检查。manual=true 时不受 5 天门控与 knownVersion 限制，
   * 成功/失败都给出行内反馈；自动检查失败完全静默。
   */
  const runCheck = useCallback(
    async (manual: boolean): Promise<void> => {
      if (checkingRef.current) return;
      checkingRef.current = true;
      setChecking(true);
      if (manual) setManualStatus(null);
      try {
        const latest = await fetchUpdateManifest();
        commitState({ ...stateRef.current, lastCheckedAt: Date.now() });
        if (isNewerVersion(latest.version, currentVersion)) {
          // 用户在检查完成前已进入设置页：直接记为已知晓，不弹窗不出红点。
          if (!manual && settingsEntered.current) {
            commitState({
              ...stateRef.current,
              lastCheckedAt: Date.now(),
              knownVersion: latest.version,
            });
            setManifest(latest);
            return;
          }
          setManifest(latest);
          if (manual || latest.version !== stateRef.current.knownVersion) {
            setNoticeOpen(true);
          }
        } else if (manual) {
          setManualStatus({
            kind: 'latest',
            text: `当前已是最新版本（v${currentVersion}）`,
          });
        }
      } catch (error) {
        if (manual) {
          setManualStatus({
            kind: 'error',
            text: `检查更新失败：${
              error instanceof Error ? error.message : '未知错误'
            }`,
          });
        }
        // 自动检查：吞掉错误，不更新 lastCheckedAt，下次启动重试。
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [commitState, currentVersion]
  );

  const runCheckRef = useRef(runCheck);
  runCheckRef.current = runCheck;

  const checkNow = useCallback(() => runCheckRef.current(true), []);
  const closeNotice = useCallback(() => {
    // mandatory 版本不允许"以后再说"，UI 侧也不会出现该按钮；双保险。
    if (manifest?.mandatory) return;
    acknowledgeUpdate();
  }, [acknowledgeUpdate, manifest]);

  // 启动：读取本地状态后延迟 3–5 秒，到期（从未检查或满 5 天）则自动查一次。
  useEffect(() => {
    if (autoScheduled.current) return;
    autoScheduled.current = true;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const loaded = await loadUpdateCheckState();
        if (cancelled) return;
        stateHydrated.current = true;
        commitState(loaded);
        if (isUpdateCheckDue(loaded)) {
          await runCheckRef.current(false);
        }
      })();
    }, 3000 + Math.random() * 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [commitState]);

  // 状态落盘：knownVersion/lastCheckedAt 变化后异步写入，失败不打扰用户。
  useEffect(() => {
    if (!stateHydrated.current) return;
    void saveUpdateCheckState(state).catch(() => undefined);
  }, [state]);

  const hasUpdateBadge =
    manifest !== null &&
    isNewerVersion(manifest.version, currentVersion) &&
    manifest.version !== state.knownVersion;

  return {
    currentVersion,
    manifest,
    checking,
    hasUpdateBadge,
    noticeOpen,
    manualStatus,
    checkNow,
    closeNotice,
    acknowledgeUpdate,
  };
}
