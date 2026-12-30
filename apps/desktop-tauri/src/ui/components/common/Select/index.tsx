/**
 * Select —— 自研下拉选择（替代原生 <select>）。
 * 基于 Popover：弹层 portal 到 body、视口翻转、滚动跟随、外部点击/Esc 关闭。
 * 菜单提供组件库式观感：浮起阴影、选项 hover/键盘高亮、选中项勾选与强调色。
 * 可达性：button[aria-haspopup=listbox] + role=listbox/option +
 * aria-activedescendant；支持 ↑↓ 移动、Home/End、Enter 选择、Esc 关闭、
 * 单字符 typeahead（与原生 select 一致）。
 * searchable 时触发器本身变为可输入 combobox（收起显示已选值，展开直接输入
 * 过滤），即组件库 showSearch + combobox 形态，菜单内不再另放搜索框。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Popover, type PopoverPlacement } from '../Popover';
import './index.css';

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
  /** 过滤/typeahead 匹配文本；缺省时 label 为字符串则取 label，否则取 value。 */
  searchText?: string;
}

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** 弹层优先方向，空间不足时自动翻转。默认 bottom。 */
  placement?: PopoverPlacement;
  /** 透传到根节点的类名（用于布局宽度等场景，如 .settings-row .ui-select）。 */
  className?: string;
  /** 无可视化 label 时提供可访问名。 */
  ariaLabel?: string;
  size?: 'md' | 'sm';
  /** 触发器变为可输入 combobox，按文本子串过滤选项。 */
  searchable?: boolean;
  /** searchable 展开后输入框为空时的占位文案。 */
  searchPlaceholder?: string;
  /** searchable 过滤无结果时的空态文案。 */
  emptyText?: string;
  /** 菜单挂载容器，默认 body；嵌在悬停浮层内时指向该浮层，避免菜单展开导致浮层关闭。 */
  getPopupContainer?: () => HTMLElement | null;
}

let uidCounter = 0;

function optionMatchText(option: SelectOption): string {
  return (
    option.searchText ??
    (typeof option.label === 'string' ? option.label : option.value)
  ).toLowerCase();
}

function firstEnabledIndex(list: SelectOption[], from: number): number {
  for (let i = 0; i < list.length; i += 1) {
    if (!list[i].disabled) return i;
  }
  return from;
}

export function Select({
  value,
  options,
  onChange,
  placeholder = '请选择',
  disabled = false,
  placement = 'bottom',
  className = '',
  ariaLabel,
  size = 'md',
  searchable = false,
  searchPlaceholder = '搜索',
  emptyText = '无匹配项',
  getPopupContainer,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [menuWidth, setMenuWidth] = useState<number>();
  // 触发器元素（button 或 combobox 外层 span），用于测量菜单最小宽度。
  const triggerElRef = useRef<HTMLElement | null>(null);
  const comboRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const typeaheadRef = useRef<{ keys: string; timer: number }>({
    keys: '',
    timer: 0,
  });
  // React 17 无 useId，用模块计数器生成 activedescendant 关联 id。
  const listIdRef = useRef(0);
  if (listIdRef.current === 0) {
    uidCounter += 1;
    listIdRef.current = uidCounter;
  }
  const listId = `ui-select-list-${listIdRef.current}`;
  const popupId = `${listId}-pop`;
  const optionId = (index: number) => `${listId}-opt-${index}`;

  const keyword = searchable ? query.trim().toLowerCase() : '';
  const visibleOptions = useMemo(
    () =>
      keyword
        ? options.filter((option) => optionMatchText(option).includes(keyword))
        : options,
    [options, keyword]
  );

  const selectedIndex = useMemo(() => {
    const index = visibleOptions.findIndex((option) => option.value === value);
    return index >= 0 ? index : -1;
  }, [visibleOptions, value]);
  const selectedOption = useMemo(
    () => options.find((option) => option.value === value),
    [options, value]
  );
  const selectedLabel =
    selectedOption && typeof selectedOption.label === 'string'
      ? selectedOption.label
      : selectedOption
      ? selectedOption.value
      : '';

  // 打开/过滤变化时激活项落在当前选中项（否则第一个可选项）。
  useLayoutEffect(() => {
    if (!open) return;
    const selected = visibleOptions.findIndex((o) => o.value === value);
    setActiveIndex(
      selected >= 0 ? selected : firstEnabledIndex(visibleOptions, 0)
    );
  }, [open, visibleOptions, value]);

  // 关闭时清空过滤词；searchable 打开后聚焦输入框并清空，准备输入。
  useEffect(() => {
    if (!open) {
      setQuery('');
    } else if (searchable) {
      setQuery('');
      comboRef.current?.focus();
      comboRef.current?.select();
    }
  }, [open, searchable]);

  // 激活项变化时滚动入视（键盘导航长列表）。
  useEffect(() => {
    if (open)
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  // 触发器宽度即菜单最小宽度；宽度变化时同步（窗口拉伸/侧栏折叠）。
  useLayoutEffect(() => {
    if (!open) return;
    const el = triggerElRef.current;
    if (!el) return;
    const measure = () => setMenuWidth(el.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);

  const moveActive = useCallback(
    (delta: number) => {
      const list = visibleOptions;
      setActiveIndex((current) => {
        let next = current;
        for (let i = 0; i < list.length; i += 1) {
          next = (next + delta + list.length) % list.length;
          if (!list[next]?.disabled) return next;
        }
        return current;
      });
    },
    [visibleOptions]
  );

  const choose = useCallback(
    (index: number) => {
      const option = visibleOptions[index];
      if (!option || option.disabled) return;
      onChange(option.value);
      setOpen(false);
      // combobox 形态选中后即完成操作，主动丢焦（避免框内残留光标与 focus 环）。
      if (searchable) comboRef.current?.blur();
    },
    [onChange, visibleOptions, searchable]
  );

  const runTypeahead = useCallback(
    (char: string) => {
      const t = typeaheadRef.current;
      window.clearTimeout(t.timer);
      t.keys = (t.keys + char.toLowerCase()).slice(-8);
      t.timer = window.setTimeout(() => {
        t.keys = '';
      }, 500);
      // 优先从当前项之后循环匹配当前累积串。
      const start = activeIndex + 1;
      for (let offset = 0; offset < visibleOptions.length; offset += 1) {
        const index = (start + offset) % visibleOptions.length;
        if (
          !visibleOptions[index].disabled &&
          optionMatchText(visibleOptions[index]).startsWith(t.keys)
        ) {
          setActiveIndex(index);
          return;
        }
      }
    },
    [activeIndex, visibleOptions]
  );

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) setOpen(true);
        else moveActive(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) setOpen(true);
        else moveActive(-1);
        break;
      case 'Home':
        if (open) {
          event.preventDefault();
          setActiveIndex(firstEnabledIndex(visibleOptions, 0));
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          for (let i = visibleOptions.length - 1; i >= 0; i -= 1) {
            if (!visibleOptions[i].disabled) {
              setActiveIndex(i);
              break;
            }
          }
        }
        break;
      case 'Enter':
      case ' ':
        event.preventDefault(); // 阻止 button 合成 click 与 Popover 自身切换冲突
        if (open) choose(activeIndex);
        else setOpen(true);
        break;
      case 'Tab':
        if (open) setOpen(false);
        break;
      default:
        if (
          open &&
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          runTypeahead(event.key);
        }
    }
  };

  // combobox 输入框键处理：打字由 onChange 自然过滤，这里只管导航/选择。
  const handleComboKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveActive(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveActive(-1);
        break;
      case 'Enter':
        event.preventDefault();
        choose(activeIndex);
        break;
      case 'Tab':
        setOpen(false);
        break;
      // Escape 由 Popover 的 document 监听统一关闭，不拦截。
    }
  };

  const menu = (
    <span
      className="select-popbody"
      id={popupId}
      style={menuWidth ? { minWidth: menuWidth } : undefined}
    >
      <span
        className="select-menu"
        role="listbox"
        id={listId}
        // 按下选项时不抢走焦点（留在触发器/输入框）。
        onMouseDown={(event) => event.preventDefault()}
      >
        {visibleOptions.length > 0 ? (
          visibleOptions.map((option, index) => {
            const selected = option.value === value;
            const active = index === activeIndex;
            return (
              <span
                key={option.value}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                id={optionId(index)}
                role="option"
                aria-selected={selected}
                aria-disabled={option.disabled || undefined}
                className={[
                  'select-option',
                  selected ? 'is-selected' : '',
                  active ? 'is-active' : '',
                  option.disabled ? 'is-disabled' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onMouseMove={() => {
                  if (!option.disabled && !active) setActiveIndex(index);
                }}
                onClick={() => choose(index)}
              >
                <span className="select-option-label">{option.label}</span>
                {selected && <Check size={13} className="select-option-tick" />}
              </span>
            );
          })
        ) : (
          <span className="select-empty">{emptyText}</span>
        )}
      </span>
    </span>
  );

  return (
    <span
      className={`ui-select${size === 'sm' ? ' is-sm' : ''}${
        className ? ` ${className}` : ''
      }`}
    >
      <Popover
        trigger="click"
        placement={placement}
        offset={4}
        showArrow={false}
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
        popupClassName="select-popup"
        getPopupContainer={getPopupContainer}
        content={menu}
      >
        {searchable ? (
          <span
            ref={(node) => {
              triggerElRef.current = node;
            }}
            className="ui-select-combo-wrap"
          >
            <input
              ref={comboRef}
              // 复用 ui-input 外观 + ui-select-trigger 布局语义（caret/右侧留白）。
              className="ui-input ui-select-trigger is-combo"
              type="text"
              role="combobox"
              disabled={disabled}
              aria-label={ariaLabel}
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                open && visibleOptions.length
                  ? optionId(activeIndex)
                  : undefined
              }
              value={open ? query : selectedLabel}
              placeholder={open ? searchPlaceholder : placeholder}
              // 开合由 focus/blur 管；阻止冒泡避免 Popover 的 click 切换把
              // 聚焦打开误切回关闭。
              onClick={(event) => event.stopPropagation()}
              onFocus={() => setOpen(true)}
              onBlur={(event) => {
                const next = event.relatedTarget as Node | null;
                if (!document.getElementById(popupId)?.contains(next)) {
                  setOpen(false);
                }
              }}
              onChange={(event) => {
                setOpen(true);
                setQuery(event.target.value);
              }}
              onKeyDown={handleComboKeyDown}
            />
            <ChevronDown
              size={14}
              className="ui-select-caret"
              aria-hidden="true"
            />
          </span>
        ) : (
          <button
            ref={(node) => {
              triggerElRef.current = node;
            }}
            type="button"
            className={[
              'ui-select-trigger',
              size === 'sm' ? 'is-sm' : '',
              !selectedOption ? 'is-placeholder' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            disabled={disabled}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={ariaLabel}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? optionId(activeIndex) : undefined}
            onKeyDown={handleTriggerKeyDown}
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              // 焦点未进入浮层内部（Tab 切走/点页面其他位置）即关闭。
              if (!document.getElementById(popupId)?.contains(next))
                setOpen(false);
            }}
          >
            <span className="ui-select-value">
              {selectedOption ? selectedOption.label : placeholder}
            </span>
            <ChevronDown
              size={14}
              className="ui-select-caret"
              aria-hidden="true"
            />
          </button>
        )}
      </Popover>
    </span>
  );
}
