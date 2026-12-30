/**
 * ClockInput —— TimePicker 风格的 HH:MM:SS 单输入时钟控件。
 * 服务范围：DraftCard 的音频/字幕切片起止时间（components/drafts/DraftClipOptions）。
 * 交互：单输入框展示 HH:MM:SS；聚焦展开三列数字点选，也可直接键入；
 * 点选即时回填，失焦/回车/外部点击解析并收起，超出分 P 时长自动纠正到上限。
 * 浮层机制统一走 Popover（portal/视口翻转/滚动跟随/外部点击与 Esc/阴影 token）。
 */
import { useEffect, useRef, useState } from 'react';
import { formatClock, pad2, parseClock } from '../../../utils/format';
import { Popover } from '../../common/Popover';
import './index.css';

const CLOCK_COLUMNS: Array<{
  key: 'h' | 'm' | 's';
  label: string;
  max: number;
}> = [
  { key: 'h', label: '时', max: 23 },
  { key: 'm', label: '分', max: 59 },
  { key: 's', label: '秒', max: 59 },
];

export function ClockInput({
  value,
  maxSeconds,
  onChange,
}: {
  /** 当前值：秒数字符串（草稿持久化格式），空串表示未选择。 */
  value: string;
  /** 分 P 总时长，键入/点选超出时自动纠正到该上限。 */
  maxSeconds: number;
  /** 提交变化后的秒数字符串；高频编辑由父组件决定是否静默持久化。 */
  onChange: (seconds: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(() =>
    value === '' ? '' : formatClock(Number(value))
  );
  const itemRefs = useRef<Array<Array<HTMLButtonElement | null>>>([[], [], []]);

  // 面板展开时把当前值在三列中居中
  useEffect(() => {
    if (!open) return;
    const seconds = parseClock(text) ?? 0;
    const current = [
      Math.floor(seconds / 3600),
      Math.floor((seconds % 3600) / 60),
      seconds % 60,
    ];
    current.forEach((n, i) =>
      itemRefs.current[i][n]?.scrollIntoView({ block: 'center' })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function emit(seconds: number) {
    // 超出分 P 时长立即纠正到总时长
    const clamped = Math.max(0, Math.min(seconds, Math.round(maxSeconds)));
    const result = String(clamped);
    setText(formatClock(clamped));
    if (result !== value) onChange(result);
  }

  function pick(index: number, n: number) {
    const base = parseClock(text) ?? 0;
    const parts = [
      Math.floor(base / 3600),
      Math.floor((base % 3600) / 60),
      base % 60,
    ];
    parts[index] = n;
    emit(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }

  function commit() {
    const parsed = parseClock(text);
    if (parsed === null) {
      if (text.trim() === '' && value !== '') onChange('');
      else if (value !== '') setText(formatClock(Number(value)));
    } else {
      emit(parsed);
    }
    setOpen(false);
  }

  const active = parseClock(text);
  const activeParts =
    active === null
      ? [-1, -1, -1]
      : [
          Math.floor(active / 3600),
          Math.floor((active % 3600) / 60),
          active % 60,
        ];

  return (
    <Popover
      trigger="click"
      placement="bottom"
      offset={6}
      showArrow={false}
      disabled={maxSeconds <= 0}
      open={open}
      onOpenChange={(next) => {
        // 外部点击/失焦等价于提交；Esc 已先在输入键处理里回滚文本，
        // 走到这里时 commit 与现值一致，为幂等空操作。
        if (!next) commit();
      }}
      popupClassName="clock-popup"
      content={
        <span className="clock-panel" role="dialog" aria-label="选择时间">
          {CLOCK_COLUMNS.map((column, index) => (
            <span className="clock-column-wrap" key={column.key}>
              <span className="clock-column">
                {Array.from({ length: column.max + 1 }, (_, n) => (
                  <button
                    type="button"
                    key={n}
                    ref={(el) => {
                      itemRefs.current[index][n] = el;
                    }}
                    className={activeParts[index] === n ? 'active' : ''}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(index, n)}
                  >
                    {pad2(n)}
                  </button>
                ))}
              </span>
              <span className="clock-column-label">{column.label}</span>
            </span>
          ))}
        </span>
      }
    >
      <input
        className="clock-text ui-input"
        type="text"
        inputMode="numeric"
        placeholder="00:00:00"
        value={open ? text : value === '' ? '' : formatClock(Number(value))}
        disabled={maxSeconds <= 0}
        // Popover 的 click 模式会在包裹层切换开合；input 自己管开合，
        // 阻止冒泡避免点输入框被误关。
        onClick={(e) => e.stopPropagation()}
        onFocus={() => {
          setText(value === '' ? '' : formatClock(Number(value)));
          setOpen(true);
        }}
        onBlur={commit}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            setText(value === '' ? '' : formatClock(Number(value)));
            setOpen(false);
          }
        }}
      />
    </Popover>
  );
}
