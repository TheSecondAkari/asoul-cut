/**
 * AiSkillsEntry —— 内嵌 CLI skill 的版本信息与 ZIP 导出。
 * 用户选择导出目录，交由 Agent 工具加载；不扫描、安装或删除外部工具的 skill。
 */
import { useEffect, useState } from 'react';
import { Bot, FolderOpen } from 'lucide-react';
import {
  exportAiSkillsPackage,
  getAiSkillsStatus,
  type SkillsStatus,
} from '../../../platform/aiSkills';
import { selectDirectory } from '../../../platform/directory';
import { joinPath, writeBinaryFile } from '../../../platform/filesystem';
import { getErrorMessage } from '../../../services/settings/directoryBrowser';
import { Button } from '../common/Button';

export function AiSkillsEntry() {
  const [status, setStatus] = useState<SkillsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getAiSkillsStatus().then(setStatus, (reason) =>
      setError(getErrorMessage(reason))
    );
  }, []);

  async function exportPackage(): Promise<void> {
    if (!status) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const directory = await selectDirectory();
      if (!directory) return;
      const archive = await exportAiSkillsPackage();
      const path = await joinPath(
        directory,
        `asoul-cut-cli-skill-${status.version}.zip`
      );
      await writeBinaryFile(path, new Uint8Array(archive).buffer);
      setNotice(`Skill 压缩包已导出：${path}`);
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-ai-skills">
      <div className="settings-row">
        <div>
          <strong>
            <Bot size={15} aria-hidden="true" /> AI 助手 Skill
          </strong>
          <p>
            导出后按所用 AI 工具的方式导入，或解压到它支持的 skills 目录。
            包含主说明、参考手册、配方示例及本机 CLI 入口。
          </p>
          {status && (
            <p className="settings-path" title={status.cliPath}>
              当前版本 {status.version} · 调用入口：{status.cliPath}
            </p>
          )}
          <p>
            也可通过命令行导出：asoul-cut-cli skill export --output
            "skill.zip"。更新应用或移动路径后，重新导出并在 AI 工具中加载。
          </p>
          {notice && <p>{notice}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="settings-actions">
          <Button
            disabled={busy || !status}
            icon={<FolderOpen size={16} />}
            loading={busy}
            onClick={() => void exportPackage()}
          >
            导出 ZIP
          </Button>
        </div>
      </div>
    </div>
  );
}
