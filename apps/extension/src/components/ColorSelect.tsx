import { useState } from 'react';
import { Space, Trigger } from '@arco-design/web-react';
import { Button } from '@arco-design/web-react';
import { SketchPicker } from 'react-color';
import { IconEdit } from '@arco-design/web-react/icon';

// 会处理成rgba格式
interface IProps {
  value?: any;
  onChange?: (value: any) => void;
}

const ColorSelect = (props: IProps) => {
  const { value, onChange } = props;
  const [color, setColor] = useState(value || '#fff');

  return (
    <Space>
      <div
        style={{ width: 56, height: 32, background: value, borderRadius: 8 }}
      />
      <Trigger
        popup={() => (
          <div
            style={{
              marginTop: 6,
              boxShadow: '0 2px 8px 0 rgba(0, 0, 0, 0.15)',
            }}
          >
            <SketchPicker
              color={color}
              onChange={(color) => {
                const { r, g, b, a } = color.rgb || {};
                setColor(`rgba(${r}, ${g}, ${b}, ${a})`);
              }}
              onChangeComplete={(color) => {
                const { r, g, b, a } = color.rgb || {};
                onChange?.(`rgba(${r}, ${g}, ${b}, ${a})`);
              }}
            />
          </div>
        )}
        trigger="click"
        position="bottom"
      >
        <Button icon={<IconEdit />} type="outline">
          pick
        </Button>
      </Trigger>
    </Space>
  );
};

export default ColorSelect;
