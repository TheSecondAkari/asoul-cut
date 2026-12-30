/**
 * DisclaimerDialog —— 软件声明弹窗（免责提示 + 免费提示）。
 * 服务范围：App 当前版本未确认时强制展示；设置页"软件声明"入口可
 * 再次打开查看。弹窗不提供关闭叉、不绑定遮罩点击、不响应 Esc，
 * 唯一关闭方式是点击「已确认」按钮（由 App 保存当前版本的确认记录）。
 */
import { CheckCircle2 } from 'lucide-react';
import { disclaimerItems } from '../../../../services/settings/disclaimer';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import './index.css';

export function DisclaimerDialog({
  version,
  confirming,
  onConfirm,
}: {
  version: string;
  confirming: boolean;
  onConfirm: () => void;
}) {
  // 不传 onClose：Modal 退化为强制弹窗（无叉、不响应 Esc/遮罩点击），
  // 唯一关闭方式是「已确认」（由 App 保存当前版本的确认记录）。
  return (
    <Modal
      className="disclaimer-dialog"
      backdropClassName="disclaimer-backdrop"
      ariaLabel="软件声明"
    >
      <div className="disclaimer-head">
        <h2>软件声明</h2>
        <span className="disclaimer-free-pill">免费 · 纯净</span>
      </div>
      <p className="disclaimer-intro">
        当前版本 v{version}，请阅读并手动确认以下声明：
      </p>
      <ol className="disclaimer-list">
        {disclaimerItems.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ol>
      <div className="disclaimer-actions">
        <Button
          variant="primary"
          className="disclaimer-confirm"
          icon={<CheckCircle2 size={15} />}
          loading={confirming}
          onClick={onConfirm}
        >
          {confirming ? '正在保存确认' : '已确认'}
        </Button>
      </div>
    </Modal>
  );
}
