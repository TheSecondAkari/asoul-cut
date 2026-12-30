/**
 * CommandLineEntry —— 设置页"命令行入口 asoul-cut-cli"。
 * 服务范围：展示 PATH/符号链接配置状态（未配置 / 已配置 / 绿色包移动后失效），
 * 提供一键配置、修复与移除。所有原生命令只做用户可撤销的用户级改动。
 */
import { useCallback, useEffect, useState } from 'react';
import { Terminal, Wrench, Trash2 } from 'lucide-react';
import {
  configureShellPath,
  getShellPathStatus,
  removeShellPath,
  type ShellPathStatus,
} from '../../../platform/shellPath';
import { getErrorMessage } from '../../../services/settings/directoryBrowser';
import { Button } from '../common/Button';
import { Tooltip } from '../common/Tooltip';
import { toast } from '../../utils/toast';

export function CommandLineEntry() {
  const [status, setStatus] = useState<ShellPathStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getShellPathStatus());
      setError(null);
    } catch (reason) {
      setError(getErrorMessage(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<ShellPathStatus>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      setStatus(next);
      // 一键配置/修复/移除均为瞬间完成的操作，结果以瞬时 toast 反馈，
      // 状态行本身会同步刷新为最新配置状态。
      toast.success(
        next.notice ?? (next.configured
          ? '已配置，重新打开终端后即可使用 asoul-cut-cli'
          : '已移除命令行入口配置')
      );
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const stateText = !status
    ? '正在检测…'
    : status.configured && status.targetExists
    ? status.notice
      ? '入口已创建（请确认 PATH 已包含入口目录）'
      : '已配置（重新打开终端后可直接用 asoul-cut-cli 调用）'
    : status.configured
    ? '已失效（绿色包可能被移动，修复后即可继续使用）'
    : '未配置';

  return (
    <div className="settings-row">
      <div>
        <strong>
          <Terminal size={15} aria-hidden="true" />{' '}
          配置命令行入口 asoul-cut-cli
        </strong>
        <p title={status?.configuredPath ?? undefined}>{stateText}</p>
        <p>
          一键配置终端入口，之后在终端/脚本里可直接输入
          asoul-cut-cli，无需输入完整路径。移动应用后请重新配置入口。
        </p>
        {status?.notice && <p>{status.notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="settings-actions">
        {status && !status.configured && (
          <Button
            disabled={busy}
            loading={busy}
            icon={<Wrench size={16} />}
            onClick={() => run(configureShellPath)}
          >
            一键配置
          </Button>
        )}
        {status?.configured && !status.targetExists && (
          <Button
            disabled={busy}
            loading={busy}
            icon={<Wrench size={16} />}
            onClick={() => run(configureShellPath)}
          >
            修复
          </Button>
        )}
        {status?.configured && (
          <Tooltip content="移除命令行入口配置">
            <button
              className="icon-button danger"
              type="button"
              aria-label="移除命令行入口配置"
              disabled={busy}
              onClick={() => run(removeShellPath)}
            >
              <Trash2 size={17} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
