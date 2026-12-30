import { Dropdown, Menu } from '@arco-design/web-react';
import { IconCaretDown } from '@arco-design/web-react/icon';
import { CSSProperties } from 'react';
import { getMap } from '../../../../../utils';

interface IProps {
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  value?: string;
  onChange?: (value: string) => void;
}

export const subTitleTypes = [
  { label: '不需字幕', value: '1' },
  { label: '需要字幕', value: '2' },
  { label: '仅需字幕', value: '3' },
];

export const subTitleTypeMap = getMap(subTitleTypes);

const localStoreKey = 'as-cut-subtitle-type';

export const getInitSTValue = () => localStorage.getItem(localStoreKey) || '1';

export const SubTitleTypeSelect = (props: IProps) => {
  const { disabled, className, style, value, onChange } = props;

  const handleChange = (key: string) => {
    if (disabled) return;
    localStorage.setItem(localStoreKey, key);
    onChange?.(key);
  };

  return (
    <Dropdown
      trigger="click"
      disabled={disabled}
      droplist={
        <Menu onClickMenuItem={(key) => handleChange(key)}>
          {subTitleTypes.map((i) => (
            <Menu.Item key={i.value}>{i.label}</Menu.Item>
          ))}
        </Menu>
      }
    >
      <span
        style={{
          fontSize: '12px',
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        {value ? subTitleTypeMap[value] : '字幕处理'}
      </span>
      <IconCaretDown
        className={className}
        style={{
          strokeWidth: 5,
          cursor: disabled ? 'not-allowed' : 'pointer',
          ...(style || {}),
        }}
      />
    </Dropdown>
  );
};
