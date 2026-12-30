import { useState } from 'react';
import { Grid } from '@arco-design/web-react';
import { PreviewTheme } from '../PreviewTheme';
import CustomThemeForm from './CustomForm';
import './index.css';

const Row = Grid.Row;
const Col = Grid.Col;

export interface ThemeProps {
  key: string;
  label: string;
  isUpload?: boolean; // 本地创建的主题才有这个标识
  theme: {
    primaryColor: string;
    fanIcon?: string;
    mainImg?: {
      src?: string;
      style?: any;
    };
    background?: {
      src?: string;
      style?: any;
    };
  };
}

const initiFormValue: any = {
  key: '',
  label: '',
  theme: {
    primaryColor: 'rgba(22,93,255,1)',
    fanIcon: '',
    mainImg: {
      src: '',
      style: {
        width: 300,
        bottom: 0,
        right: 0,
        zIndex: 5,
        opacity: 1,
      },
      opacityConfig: {
        type: 'opacity',
        direction: 'to bottom',
        startPosition: 50,
        endPosition: 100,
        startOpacity: 1,
        endOpacity: 0,
      },
    },
    background: {
      src: 'https://i0.hdslb.com/bfs/album/4754e2d3ef37172090c18bd36238951c4ffe91dc.jpg@1295w.webp',
      style: {
        zIndex: 1,
        objectFit: 'contain',
        opacity: 0.2,
      },
      opacityConfig: {
        type: 'opacity',
        direction: 'to bottom',
        startPosition: 50,
        endPosition: 100,
        startOpacity: 1,
        endOpacity: 0,
      },
    },
  },
};

const CustomTheme = (props: { type?: 'popup' | 'options' }) => {
  const { type } = props;
  const [formValue, setFormValue] = useState(initiFormValue);

  return (
    <div className="custom_theme_form">
      <Row gutter={16}>
        <Col span={12}>
          <div style={{ marginBottom: 16 }}>主题自定义配置:</div>
          <CustomThemeForm
            initialValues={initiFormValue}
            onChange={(values) => {
              setFormValue(values);
              console.log('form_values', values);
            }}
            onSuccess={() => {}}
          />
        </Col>
        <Col
          span={12}
          style={{
            minHeight: 750,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
          }}
        >
          <div style={{ padding: '16px 0px' }}>插件主题预览：</div>
          <div
            style={{
              background: '#ececec70',
              height: 770,
              position: 'relative',
            }}
          >
            <PreviewTheme theme={formValue} />
          </div>
        </Col>
      </Row>
    </div>
  );
};

export default CustomTheme;
