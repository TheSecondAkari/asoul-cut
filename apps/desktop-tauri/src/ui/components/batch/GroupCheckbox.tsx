/**
 * GroupCheckbox —— 支持 indeterminate 半选态的组选框。
 * 服务范围：BatchDownloadPanel 合集/多 P 列表中“整个视频”的勾选（无私有样式，
 * 使用原生 checkbox，indeterminate 通过 ref 同步）。
 */
import { useEffect, useRef } from 'react';

export function GroupCheckbox({
  checked,
  mixed,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  /** 半选态（组内仅部分分 P 被勾选）。 */
  mixed: boolean;
  disabled: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={label}
    />
  );
}
