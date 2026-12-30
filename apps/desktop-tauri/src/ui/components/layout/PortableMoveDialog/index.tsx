/**
 * PortableMoveDialog —— Windows 绿色包整目录移动后的续传选择弹窗。
 * 服务范围：App 启动迁移闸门检出移动时挂载；选择“跟随续传/放弃旧分片”与
 * “以后自动跟随”，实际改写与清理逻辑在 App + services/portableRootMigration。
 */
import { FolderTree } from 'lucide-react';
import type { PortableMoveChoice } from '../../../../services/tasks/portableRootMigration';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import './index.css';

export function PortableMoveDialog({
  oldRoot,
  newRoot,
  affectedCount,
  customDirectoryInside,
  busy,
  error,
  autoFollowChecked,
  onChoose,
  onAutoFollowChange,
}: {
  oldRoot: string;
  newRoot: string;
  affectedCount: number;
  /** 用户自定义临时目录位于旧程序文件夹内（将一并跟随）。 */
  customDirectoryInside: boolean;
  busy: boolean;
  error: string | null;
  autoFollowChecked: boolean;
  onChoose: (choice: PortableMoveChoice) => void;
  onAutoFollowChange: (checked: boolean) => void;
}) {
  return (
    <Modal className="migration-dialog" ariaLabelledBy="portable-move-title">
      <div className="migration-heading">
        <FolderTree size={20} />
        <div>
          <h2 id="portable-move-title">检测到软件文件夹已移动</h2>
          <p>未完成任务的临时文件位置需要随之更新</p>
        </div>
      </div>
      <dl className="migration-paths">
        <div>
          <dt>原位置</dt>
          <dd title={oldRoot}>{oldRoot}</dd>
        </div>
        <div>
          <dt>新位置</dt>
          <dd title={newRoot}>{newRoot}</dd>
        </div>
      </dl>
      <p className="migration-summary">
        检测到 {affectedCount} 个未完成任务的下载 分片随文件夹移动到了新位置；
        {customDirectoryInside
          ? '临时文件目录设置位于原文件夹内，将一并跟随。'
          : '将更新任务记录指向新位置。'}
        分片复用前仍会重新校验，校验不通过则自动重新下载。
      </p>
      {error && (
        <div className="error-state" role="alert">
          {error}
        </div>
      )}
      <label className="migration-auto">
        <input
          type="checkbox"
          checked={autoFollowChecked}
          disabled={busy}
          onChange={(event) => onAutoFollowChange(event.target.checked)}
        />
        以后移动文件夹时自动跟随，不再提示
      </label>
      <div className="migration-actions">
        <Button disabled={busy} onClick={() => onChoose('discard')}>
          放弃旧分片，重新下载
        </Button>
        <Button
          variant="primary"
          loading={busy}
          icon={<FolderTree size={17} />}
          onClick={() => onChoose('follow')}
        >
          跟随到新位置并续传（推荐）
        </Button>
      </div>
    </Modal>
  );
}
