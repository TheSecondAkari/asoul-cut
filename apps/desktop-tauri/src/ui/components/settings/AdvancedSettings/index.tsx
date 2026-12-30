/**
 * AdvancedSettings —— 设置页"高级设置"折叠区（默认不展开）。
 * 服务范围：收纳命令行环境变量（asoul-cut-cli PATH）与 AI 助手 skill 导出
 * 两类额外使用方式。它们不是下载主流程的必需品，因此默认收起并明确提示
 * 不理解可直接忽略；内部仅组合两个既有条目组件，不持有各自的原生命令状态。
 */
import { useState } from 'react';
import { ChevronDown, Wrench } from 'lucide-react';
import { CommandLineEntry } from '../CommandLineEntry';
import { AiSkillsEntry } from '../AiSkillsEntry';
import './index.css';

export function AdvancedSettings() {
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="surface settings-view advanced-settings">
      <button
        className="section-heading advanced-toggle"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <div>
          <h2>高级设置</h2>
        </div>
        <span className="advanced-toggle-side">
          <Wrench size={18} aria-hidden="true" />
          <ChevronDown
            size={20}
            className={`advanced-chevron${
              expanded ? ' advanced-chevron-open' : ''
            }`}
            aria-hidden="true"
          />
        </span>
      </button>
      {expanded && (
        <div className="advanced-body">
          <p className="advanced-intro">
            以下是命令行脚本与 AI 助手相关的额外使用方式，不配置也完全不影响
            正常下载。若不理解，直接忽略即可，无需关注。
          </p>
          <CommandLineEntry />
          <AiSkillsEntry />
        </div>
      )}
    </section>
  );
}
