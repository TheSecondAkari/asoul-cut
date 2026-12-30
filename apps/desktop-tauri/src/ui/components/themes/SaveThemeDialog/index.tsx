/**
 * SaveThemeDialog —— 主题页“另存为主题”模态弹窗。
 * 服务范围：ThemesView 容器；纯展示+回调，开关与名称状态由容器持有。
 * 删除主题的二次确认走磁贴按钮上的 Popconfirm，不再使用弹窗。
 */
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import { Modal } from '../../common/Modal';
import './index.css';

export function SaveThemeDialog({
  open,
  name,
  busy,
  error,
  onNameChange,
  onClose,
  onConfirm,
}: {
  open: boolean;
  name: string;
  busy: boolean;
  error: string;
  onNameChange: (name: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <Modal
      className="theme-dialog"
      ariaLabel="另存为主题"
      showClose={false}
      onClose={onClose}
    >
      <h3>另存为主题</h3>
      <Input
        autoFocus
        aria-label="主题名称"
        maxLength={60}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder="给主题取个名字"
      />
      <div className="theme-dialog-actions">
        <Button disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button
          variant="primary"
          disabled={busy || !name.trim()}
          onClick={onConfirm}
        >
          保存
        </Button>
      </div>
      {error && (
        <p className="error-state" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
