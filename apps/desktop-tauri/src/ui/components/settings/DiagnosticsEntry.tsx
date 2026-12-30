/**
 * DiagnosticsEntry —— 设置页“帮助与诊断”区块。
 * 服务范围：一键导出本地诊断日志（任务失败、界面异常、原生崩溃与启动环境），
 * 日志由原生层持久化，关闭或重启应用后仍保留。
 */
import { useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { exportDiagnostics } from '../../../platform/diagnostics';
import { Button } from '../common/Button';
import { toast } from '../../utils/toast';
import './index.css';

export function DiagnosticsEntry() {
  const [busy, setBusy] = useState(false);

  async function handleExport(): Promise<void> {
    setBusy(true);
    try {
      const path = await exportDiagnostics();
      if (path) {
        toast.success(`诊断日志已保存：${path}`, { duration: 8000 });
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : '导出诊断日志失败'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface diagnostics-entry">
      <div className="diagnostics-entry-head">
        <div>
          <h3>帮助与诊断</h3>
          <p>
            导出本地错误日志（任务失败、界面异常与崩溃），发送给应用作者排查修复问题。
            日志在关闭或重启应用后仍会保留；不需要时忽略此功能即可。
          </p>
          <p>日志包含视频 ID、本地目录与文件名，不包含账号凭据。</p>
        </div>
        <Button
          icon={<LifeBuoy size={15} />}
          loading={busy}
          disabled={busy}
          onClick={() => void handleExport()}
        >
          导出诊断日志
        </Button>
      </div>
    </section>
  );
}
