import React, { useState } from 'react';
import { Tabs } from '@arco-design/web-react';
import ConfigForm from '../../components/ConfigForm';
import CustomTheme from '../../components/CustomTheme';
import SharedTheme from '../../components/SharedTheme';
import Instruction from '../../components/Instruction';
import { LocalImgModel } from '../../models/LocalImgModel';

import '@arco-design/web-react/dist/css/arco.css';
import './Options.css';

const TabPane = Tabs.TabPane;

interface Props {
  title: string;
}

const Options: React.FC<Props> = ({ title }: Props) => {
  const [tabKey, setTabKey] = useState(
    window.location.href.split('?')[1]?.split('=')?.[1] || 'config'
  );

  return (
    <div className="OptionsContainer">
      <div
        style={{
          height: '100%',
          width: '100%',
          overflowX: 'hidden',
        }}
      >
        {/* @ts-ignore */}
        <LocalImgModel.Provider>
          <Tabs activeTab={tabKey} onChange={setTabKey}>
            <TabPane key="config" title="基础配置"></TabPane>
            <TabPane key="create" title="自定义主题"></TabPane>
            <TabPane key="instruction" title="插件使用说明"></TabPane>
            <TabPane key="download_whole" title="下载完整视频说明"></TabPane>
            <TabPane key="shared" title="共享主题库(废弃)"></TabPane>
          </Tabs>
          {tabKey === 'config' ? (
            <div style={{ margin: '0 -16px' }}>
              <ConfigForm
                type="options"
                onOpenInstruction={() => setTabKey('instruction')}
              />
            </div>
          ) : tabKey === 'create' ? (
            <CustomTheme type="options" />
          ) : tabKey === 'shared' ? (
            <SharedTheme onBack={() => setTabKey('create')} />
          ) : tabKey === 'download_whole' ? (
            <Instruction type="desktop_instruction" />
          ) : tabKey === 'instruction' ? (
            <Instruction />
          ) : null}
        </LocalImgModel.Provider>
      </div>
    </div>
  );
};

export default Options;
