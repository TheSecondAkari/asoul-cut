/**
 * Sidebar —— 应用左侧导航：添加视频主按钮、视图导航与登录态入口。
 * 服务范围：App 应用骨架；导航项中的“开发回归”仅 DEV 构建注册，随生产构建 DCE。
 */
import {
  FlaskConical,
  ListTodo,
  LogIn,
  LogOut,
  Palette,
  Plus,
  Settings,
} from 'lucide-react';
import type { LoginUser } from '../../../../services/auth/auth';
import { runtime } from '../../../../platform/runtime';
import { Spin } from '../../common/Spin';
import { Tooltip } from '../../common/Tooltip';
import { CoverImage } from '../../common/CoverImage';
import './index.css';

/** 大会员身份图标（本地素材，替换原文字徽标）。中文文件名经编码后引用。 */
const vipIconUrl = encodeURI('/icons/B站大会员.png');

/** 应用主视图标识（App 持有当前视图状态）。 */
export type AppView = 'tasks' | 'settings' | 'themes' | 'regression';

const navigation: Array<{
  value: AppView;
  label: string;
  icon: typeof ListTodo;
}> = [
  { value: 'tasks', label: '下载任务', icon: ListTodo },
  { value: 'themes', label: '外观与主题', icon: Palette },
  { value: 'settings', label: '设置', icon: Settings },
  // 开发回归入口仅 DEV 构建出现；生产构建由 import.meta.env.DEV 死代码消除
  ...(import.meta.env.DEV
    ? ([
        { value: 'regression', label: '开发回归', icon: FlaskConical },
      ] as const)
    : []),
];

export function Sidebar({
  activeView,
  onNavigate,
  addDisabled,
  badgeCount,
  settingsBadge,
  user,
  loginRestoring,
  authDisabled,
  regressionLocked,
  onAdd,
  onLogin,
  onLogout,
}: {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  /** 添加按钮禁用：回归/添加/草稿事务进行中，或启动迁移与历史尚未就绪。 */
  addDisabled: boolean;
  /** 导航徽标数字（进行中任务 + 待下载草稿数）。 */
  badgeCount: number;
  /** "设置"项红点：有用户未知晓的新版本。 */
  settingsBadge: boolean;
  user: LoginUser | null;
  loginRestoring: boolean;
  /** 登录/登出按钮禁用：全局交互锁定期。 */
  authDisabled: boolean;
  /** DEV 回归批量操作进行中：锁定到其他页面的切换。 */
  regressionLocked: boolean;
  onAdd: () => void;
  onLogin: () => void;
  onLogout: () => void;
}) {
  return (
    <nav className="sidebar" aria-label="主导航">
      <button className="add-primary" disabled={addDisabled} onClick={onAdd}>
        <Plus size={18} />
        <span>添加视频</span>
        <kbd>{runtime.os === 'Windows' ? 'Ctrl K' : '⌘ K'}</kbd>
      </button>
      <div className="nav-label">工作空间</div>
      {navigation.map((item) => {
        const Icon = item.icon;
        const navigationLocked =
          import.meta.env.DEV &&
          regressionLocked &&
          item.value !== 'regression';
        return (
          <button
            key={item.value}
            type="button"
            className={activeView === item.value ? 'active' : undefined}
            aria-current={activeView === item.value ? 'page' : undefined}
            disabled={navigationLocked}
            title={
              navigationLocked
                ? '开发回归操作进行中，请先等待完成或停止'
                : undefined
            }
            onClick={() => onNavigate(item.value)}
          >
            <Icon size={18} />
            <span>{item.label}</span>
            {item.value === 'tasks' && badgeCount > 0 ? (
              <small>{badgeCount}</small>
            ) : null}
            {item.value === 'settings' && settingsBadge ? (
              <i className="nav-dot" aria-label="发现新版本" />
            ) : null}
          </button>
        );
      })}
      <div className="sidebar-scene" aria-hidden="true">
        <div className="mascot" />
      </div>
      <div className="sidebar-auth">
        {user ? (
          <>
            <span className="sidebar-auth-user" title={user.name}>
              <CoverImage
                className="sidebar-auth-avatar"
                source={user.avatarUrl}
                alt=""
              />
              <span className="sidebar-auth-name">{user.name}</span>
              {user.isVip ? (
                <img
                  className="sidebar-auth-vip"
                  src={vipIconUrl}
                  alt="大会员"
                  title="大会员"
                  draggable={false}
                />
              ) : null}
            </span>
            <Tooltip content="退出登录">
              <button
                className="sidebar-auth-logout"
                type="button"
                disabled={authDisabled}
                aria-label="退出登录"
                onClick={onLogout}
              >
                <LogOut size={16} />
              </button>
            </Tooltip>
          </>
        ) : (
          <button
            className="sidebar-login-button"
            type="button"
            disabled={loginRestoring || authDisabled}
            onClick={onLogin}
          >
            {loginRestoring ? <Spin size={16} /> : <LogIn size={16} />}
            <span>{loginRestoring ? '恢复登录' : '扫码登录'}</span>
          </button>
        )}
      </div>
    </nav>
  );
}
