// 全局样式必须最先加载：组件目录下的 index.css 随后加载，保持对全局规则的覆盖顺序。
import './styles/index.css';
import { runtime } from '../platform/runtime';
import { closeWindow } from '../platform/window';
import { TitleBar } from './components/layout/TitleBar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  getLoginUser,
  logout,
  restoreLoginSession,
  type LoginUser,
} from '../services/auth/auth';
import {
  chooseDirectory,
  getErrorMessage,
} from '../services/settings/directoryBrowser';
import {
  loadSettings,
  saveSettings,
  hasAcceptedCurrentDisclaimer,
  type DesktopSettings,
  defaultSettings,
} from '../services/settings/settings';
import {
  getStructuralPortableAppRoot,
  resolveTaskWorkspaceRoot,
} from '../services/tasks/taskWorkspace';
import {
  applyPortableRootMove,
  detectPortableRootMove,
  type PortableMoveChoice,
  type PortableMovePlan,
} from '../services/tasks/portableRootMigration';
import {
  loadDownloadTasks,
  saveDownloadTasks,
  type DownloadTask,
} from '../services/tasks/downloadTasks';
import { removeDownloadTaskArtifacts } from '../services/export/exportClip';
import { DevRegression } from './dev/DevRegression';
import { SettingsView } from './components/settings/SettingsView';
import { TaskCenter } from './components/tasks/TaskCenter';
import { useDownloadTasks } from './hooks/useDownloadTasks';
import { VideoWorkspace } from './components/workspace/VideoWorkspace';
import { ThemesView } from './components/themes/ThemesView';
import { useThemes } from './hooks/useThemes';
import { useQrLogin } from './hooks/useQrLogin';
import { useUpdateCheck } from './hooks/useUpdateCheck';
import { Sidebar, type AppView } from './components/layout/Sidebar';
import { LoginDialog } from './components/layout/LoginDialog';
import { PortableMoveDialog } from './components/layout/PortableMoveDialog';
import { DisclaimerDialog } from './components/layout/DisclaimerDialog';
import { UpdateNoticeDialog } from './components/settings/VersionUpdate/UpdateNoticeDialog';
import { Modal } from './components/common/Modal';
import { ToastHost } from './components/common/Toast';
import { toast } from './utils/toast';

type PortableMovePrompt = {
  plan: PortableMovePlan;
  preMigrationSettings: DesktopSettings;
  preMigrationTasks: DownloadTask[];
  busy: boolean;
  error: string | null;
  autoFollowChecked: boolean;
};

/**
 * App —— 顶层组装与启动闸门。
 * 职责：登录态恢复、设置与工作区解析、便携目录移动迁移闸门、视图路由、
 * 添加视频弹窗；导航/登录/迁移展示下沉到 components/layout，任务编排在 hooks。
 */
export function App() {
  const [activeView, setActiveView] = useState<AppView>('tasks');
  const [addOpen, setAddOpen] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const [focusDraftIds, setFocusDraftIds] = useState<string[]>([]);
  const themes = useThemes();
  const [user, setUser] = useState<LoginUser | null>(() => getLoginUser());
  const [loginRestoring, setLoginRestoring] = useState(true);
  const [settings, setSettings] = useState<DesktopSettings>(defaultSettings);
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [migrationResolved, setMigrationResolved] = useState(false);
  const [movePrompt, setMovePrompt] = useState<PortableMovePrompt | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [videoWorkspaceVersion, setVideoWorkspaceVersion] = useState(0);
  // 软件声明弹窗：每个应用版本首次启动强制确认，之后可从设置页再次查看。
  const [disclaimerOpen, setDisclaimerOpen] = useState(false);
  // 回归解析、批量编排和清理期间锁定切页与登录态，避免组件卸载后继续
  // 入队，也避免同一批次前后使用不同的会员权限。
  const [regressionOperationLocked, setRegressionOperationLocked] =
    useState(false);
  /** 一次性操作错误统一用 toast 反馈，按错误时长自动消失，不占顶部版面。 */
  function reportError(message: string): void {
    toast.error(message);
  }

  const login = useQrLogin((nextUser) => {
    setUser(nextUser);
    setVideoWorkspaceVersion((version) => version + 1);
  });
  const updateCheck = useUpdateCheck();
  const taskManager = useDownloadTasks({
    ready: !loginRestoring && Boolean(workspaceRoot) && migrationResolved,
    workspaceRoot,
    historyEnabled: migrationResolved,
  });

  const activeTaskCount = useMemo(
    () =>
      taskManager.tasks.filter(
        (task) => task.status === 'pending' || task.status === 'running'
      ).length,
    [taskManager.tasks]
  );
  const disclaimerAccepted = hasAcceptedCurrentDisclaimer(settings);
  const interactionLocked =
    !disclaimerAccepted ||
    regressionOperationLocked ||
    addingBusy ||
    taskManager.draftBusy;
  // 强制登录闸门：未登录（且启动恢复已结束、免责声明确认、迁移就绪）时，
  // 自动弹出不可关闭的扫码登录；登录成功由 useQrLogin 回调写入 user 后解除。
  const loginGateActive =
    !loginRestoring &&
    migrationResolved &&
    disclaimerAccepted &&
    !user;
  // 帧模式同步到 body：toast 等经 portal 挂到 body 的浮层不在 .app-shell 子树，
  // 无法继承 frame-* 类；Windows 自绘/兼容帧下需据此避开顶部 40px 标题栏条带。
  useEffect(() => {
    const frameClass = `frame-${runtime.frame}`;
    document.body.classList.add(frameClass);
    return () => document.body.classList.remove(frameClass);
  }, []);
  useEffect(() => {
    if (loginGateActive && !login.open) void login.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginGateActive, login.open]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !interactionLocked &&
        migrationResolved &&
        user
      ) {
        event.preventDefault();
        setAddOpen(true);
      }
      // 添加视频窗口的 Esc 关闭由 common/Modal 统一处理。
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [interactionLocked, migrationResolved, user]);

  // 启动：恢复登录态与设置；Windows release 先处理绿色包移动迁移弹窗
  // （弹窗等待期间不放开 workspaceRoot/历史闸门），最后解析任务工作区。
  useEffect(() => {
    let active = true;
    void Promise.all([restoreLoginSession(), loadSettings()])
      .then(async ([restoredUser, restoredSettings]) => {
        let effectiveSettings = restoredSettings;

        // Windows release：检测绿色包整目录移动。弹窗等待期间不放开
        // workspaceRoot / 历史加载闸门，待下载任务保持暂停。
        const structuralRoot = await getStructuralPortableAppRoot();
        if (structuralRoot) {
          const historyTasks = await loadDownloadTasks();
          const movePlan = await detectPortableRootMove(
            restoredSettings,
            historyTasks
          );
          if (movePlan) {
            if (restoredSettings.autoFollowPortableRoot) {
              const result = await applyPortableRootMove({
                plan: movePlan,
                settings: restoredSettings,
                tasks: historyTasks,
                choice: 'follow',
                rememberAutoFollow: false,
              });
              await saveSettings(result.settings);
              await saveDownloadTasks(result.tasks);
              effectiveSettings = result.settings;
            } else {
              if (!active) return;
              setUser(restoredUser);
              setSettings(restoredSettings);
              setMovePrompt({
                plan: movePlan,
                preMigrationSettings: restoredSettings,
                preMigrationTasks: historyTasks,
                busy: false,
                error: null,
                autoFollowChecked: false,
              });
              return;
            }
          } else if (restoredSettings.lastPortableRoot !== structuralRoot) {
            // 首次启动或无受影响任务：只刷新标记，不打扰用户。
            effectiveSettings = {
              ...restoredSettings,
              lastPortableRoot: structuralRoot,
            };
            await saveSettings(effectiveSettings);
          }
        }

        const resolvedWorkspaceRoot = await resolveTaskWorkspaceRoot(
          effectiveSettings.temporaryDirectory
        );
        if (!active) return;
        setUser(restoredUser);
        setSettings(effectiveSettings);
        setWorkspaceRoot(resolvedWorkspaceRoot);
        setMigrationResolved(true);
      })
      .catch((error) => {
        if (active) reportError(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoginRestoring(false);
      });
    return () => {
      active = false;
    };
  }, []);

  /** 设置加载完成后：首次使用或应用版本变化都必须手动重新确认。 */
  useEffect(() => {
    if (!loginRestoring && !disclaimerAccepted) {
      setDisclaimerOpen(true);
    }
  }, [loginRestoring, disclaimerAccepted]);

  /** 保存当前版本的手动确认后才关闭；设置页重复查看只关闭。 */
  async function handleDisclaimerConfirm(): Promise<void> {
    if (settingsSaving) return;
    if (disclaimerAccepted) {
      setDisclaimerOpen(false);
      return;
    }
    const next = {
      ...settings,
      disclaimerAccepted: true,
      disclaimerAcceptedVersion: updateCheck.currentVersion,
    };
    setSettingsSaving(true);
    try {
      await saveSettings(next);
      setSettings(next);
      setDisclaimerOpen(false);
    } catch (error) {
      // 落盘失败保留弹窗，让用户可重试，不把确认误报为成功。
      reportError(getErrorMessage(error));
    } finally {
      setSettingsSaving(false);
    }
  }

  /** 迁移弹窗回调：应用用户选择，discard 时删除新位置残留工作目录，再解析工作区放行闸门。 */
  async function handlePortableMoveChoice(
    choice: PortableMoveChoice
  ): Promise<void> {
    const prompt = movePrompt;
    if (!prompt || prompt.busy) {
      return;
    }
    setMovePrompt({ ...prompt, busy: true, error: null });
    try {
      const result = await applyPortableRootMove({
        plan: prompt.plan,
        settings: prompt.preMigrationSettings,
        tasks: prompt.preMigrationTasks,
        choice,
        rememberAutoFollow: prompt.autoFollowChecked,
      });
      await saveSettings(result.settings);
      await saveDownloadTasks(result.tasks);
      // discard：删除新位置的残留工作目录；失败则保留弹窗错误，
      // 用户可重试或改选「跟随续传」（不删除任何文件）。
      for (const target of result.discardTargets) {
        await removeDownloadTaskArtifacts(target.workspaceRoot, target.taskId);
      }
      const resolvedWorkspaceRoot = await resolveTaskWorkspaceRoot(
        result.settings.temporaryDirectory
      );
      setSettings(result.settings);
      setWorkspaceRoot(resolvedWorkspaceRoot);
      setMovePrompt(null);
      setMigrationResolved(true);
    } catch (error) {
      setMovePrompt((current) =>
        current
          ? { ...current, busy: false, error: getErrorMessage(error) }
          : current
      );
    }
  }

  async function handleLogout(): Promise<void> {
    try {
      await logout();
    } catch (error) {
      reportError(getErrorMessage(error));
    } finally {
      setUser(null);
      setVideoWorkspaceVersion((version) => version + 1);
    }
  }

  /** 保存更新后的设置（所有目录选择 handler 的公共落盘步骤）。 */
  async function persistSettings(
    nextSettings: DesktopSettings,
    nextWorkspaceRoot?: string
  ): Promise<void> {
    setSettingsSaving(true);
    try {
      await saveSettings(nextSettings);
      setSettings(nextSettings);
      if (nextWorkspaceRoot !== undefined) {
        setWorkspaceRoot(nextWorkspaceRoot);
      }
    } catch (error) {
      reportError(getErrorMessage(error));
    } finally {
      setSettingsSaving(false);
    }
  }

  async function handleChooseDefaultDirectory(): Promise<void> {
    try {
      const directory = await chooseDirectory();
      if (!directory) return;
      await persistSettings({
        ...settings,
        defaultDownloadDirectory: directory.path,
      });
    } catch (error) {
      reportError(getErrorMessage(error));
    }
  }

  async function handleClearDefaultDirectory(): Promise<void> {
    try {
      await persistSettings({
        ...settings,
        defaultDownloadDirectory: null,
      });
    } catch (error) {
      reportError(getErrorMessage(error));
    }
  }

  async function handleChooseTemporaryDirectory(): Promise<void> {
    try {
      const directory = await chooseDirectory();
      if (!directory) return;
      const nextSettings = {
        ...settings,
        temporaryDirectory: directory.path,
      };
      const nextWorkspaceRoot = await resolveTaskWorkspaceRoot(directory.path);
      await persistSettings(nextSettings, nextWorkspaceRoot);
    } catch (error) {
      reportError(getErrorMessage(error));
    }
  }

  async function handleUseDefaultTemporaryDirectory(): Promise<void> {
    try {
      const nextSettings = {
        ...settings,
        temporaryDirectory: null,
      };
      const nextWorkspaceRoot = await resolveTaskWorkspaceRoot(null);
      await persistSettings(nextSettings, nextWorkspaceRoot);
    } catch (error) {
      reportError(getErrorMessage(error));
    }
  }

  return (
    <div
      className={`app-shell frame-${runtime.frame}`}
      data-platform={runtime.os === 'Windows' ? 'windows' : 'mac'}
    >
      <div className="content-backdrop" aria-hidden="true" />
      <TitleBar />
      <div className="app-layout">
        <Sidebar
          activeView={activeView}
          onNavigate={(view) => {
            setActiveView(view);
            // 进入设置页即视为已知晓新版本：清除红点，通知弹窗不再自动出现。
            if (view === 'settings') {
              updateCheck.acknowledgeUpdate();
            }
          }}
          addDisabled={
            interactionLocked ||
            !migrationResolved ||
            !taskManager.historyLoaded ||
            !user
          }
          badgeCount={activeTaskCount + taskManager.drafts.length}
          settingsBadge={updateCheck.hasUpdateBadge}
          user={user}
          loginRestoring={loginRestoring}
          authDisabled={interactionLocked}
          regressionLocked={regressionOperationLocked}
          onAdd={() => setAddOpen(true)}
          onLogin={() => void login.start()}
          onLogout={() => void handleLogout()}
        />

        <main className="workspace">
          {taskManager.historyError && (
            <p className="error-state" role="alert">
              任务历史读取失败：{taskManager.historyError}{' '}
              <button type="button" onClick={taskManager.retryHistory}>
                重试读取
              </button>
            </p>
          )}
          {taskManager.persistenceError && (
            <p className="error-state" role="alert">
              任务保存失败：{taskManager.persistenceError}
            </p>
          )}

          {activeView === 'tasks' && (
            <TaskCenter
              drafts={taskManager.drafts}
              draftBusy={taskManager.draftBusy}
              identityVersion={videoWorkspaceVersion}
              focusIds={focusDraftIds}
              onEditDrafts={taskManager.editDrafts}
              onStartDrafts={taskManager.startDrafts}
              onRemoveDraft={taskManager.removeDraft}
              onWithdraw={taskManager.withdraw}
              tasks={taskManager.tasks}
              onPause={taskManager.pause}
              onResume={taskManager.resume}
              onRetry={taskManager.retry}
              onRemove={(taskId) => {
                void taskManager.remove(taskId).then((warning) => {
                  if (warning) {
                    toast.warning(warning);
                  }
                });
              }}
              onClearCompleted={taskManager.clearCompleted}
              onError={reportError}
            />
          )}
          {activeView === 'settings' && (
            <SettingsView
              preferences={settings.qualityPreferences}
              onPreferencesChange={(preferences) => {
                if (settingsSaving) return;
                setSettingsSaving(true);
                const next = { ...settings, qualityPreferences: preferences };
                void saveSettings(next)
                  .then(() => setSettings(next))
                  .catch((e) => reportError(getErrorMessage(e)))
                  .finally(() => setSettingsSaving(false));
              }}
              companions={settings.exportCompanions}
              onCompanionsChange={(exportCompanions) => {
                if (settingsSaving) return;
                setSettingsSaving(true);
                const next = { ...settings, exportCompanions };
                void saveSettings(next)
                  .then(() => setSettings(next))
                  .catch((e) => reportError(getErrorMessage(e)))
                  .finally(() => setSettingsSaving(false));
              }}
              defaultDownloadDirectory={settings.defaultDownloadDirectory}
              temporaryDirectory={settings.temporaryDirectory}
              resolvedWorkspaceRoot={workspaceRoot}
              saving={settingsSaving}
              onChooseDirectory={() => void handleChooseDefaultDirectory()}
              onClearDirectory={() => void handleClearDefaultDirectory()}
              onChooseTemporaryDirectory={() =>
                void handleChooseTemporaryDirectory()
              }
              onUseDefaultTemporaryDirectory={() =>
                void handleUseDefaultTemporaryDirectory()
              }
              currentVersion={updateCheck.currentVersion}
              updateManifest={updateCheck.manifest}
              updateChecking={updateCheck.checking}
              updateManualStatus={updateCheck.manualStatus}
              onCheckUpdate={updateCheck.checkNow}
              onOpenDisclaimer={() => setDisclaimerOpen(true)}
            />
          )}
          {activeView === 'themes' && <ThemesView themes={themes} />}
          {activeView === 'regression' && import.meta.env.DEV && (
            <DevRegression
              tasks={taskManager.tasks}
              onEnqueue={taskManager.enqueue}
              onBatchRunningChange={setRegressionOperationLocked}
              onRemoveTask={async (taskId, options) => {
                const warning = await taskManager.remove(taskId, options);
                if (warning) toast.warning(warning);
                return warning;
              }}
            />
          )}
        </main>
      </div>
      {addOpen && (
        <Modal
          className="add-dialog"
          ariaLabel="添加视频"
          showClose={false}
          closeDisabled={addingBusy}
          closeLabel="关闭添加窗口"
          onClose={() => setAddOpen(false)}
        >
          <button
            className="close-button add-close"
            aria-label="关闭添加窗口"
            disabled={addingBusy}
            onClick={() => setAddOpen(false)}
          >
            <X size={18} />
          </button>
          <VideoWorkspace
            key={videoWorkspaceVersion}
            defaultDownloadDirectory={settings.defaultDownloadDirectory}
            preferences={settings.qualityPreferences}
            companions={settings.exportCompanions}
            onAdd={taskManager.addDrafts}
            onBusy={setAddingBusy}
            onAdded={(ids) => {
              setFocusDraftIds(ids);
              setActiveView('tasks');
              setAddOpen(false);
            }}
          />
        </Modal>
      )}

      {login.open && (
        <LoginDialog
          message={login.message}
          error={login.error}
          qrImage={login.qrImage}
          canRetry={!login.busy && Boolean(login.error)}
          forced={!user}
          onClose={login.close}
          onRetry={() => void login.start()}
          onExit={() => void closeWindow()}
        />
      )}

      {movePrompt && (
        <PortableMoveDialog
          oldRoot={movePrompt.plan.oldRoot}
          newRoot={movePrompt.plan.newRoot}
          affectedCount={movePrompt.plan.affectedTasks.length}
          customDirectoryInside={Boolean(movePrompt.plan.customDirectoryInside)}
          busy={movePrompt.busy}
          error={movePrompt.error}
          autoFollowChecked={movePrompt.autoFollowChecked}
          onChoose={(choice) => void handlePortableMoveChoice(choice)}
          onAutoFollowChange={(checked) =>
            setMovePrompt((current) =>
              current ? { ...current, autoFollowChecked: checked } : current
            )
          }
        />
      )}

      {updateCheck.noticeOpen && updateCheck.manifest && (
        <UpdateNoticeDialog
          manifest={updateCheck.manifest}
          onClose={updateCheck.closeNotice}
        />
      )}

      {disclaimerOpen && (
        <DisclaimerDialog
          version={updateCheck.currentVersion}
          confirming={settingsSaving}
          onConfirm={() => void handleDisclaimerConfirm()}
        />
      )}

      <ToastHost />
    </div>
  );
}
