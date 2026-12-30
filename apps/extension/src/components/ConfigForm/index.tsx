import { useEffect, useState } from 'react';
import {
  Tooltip,
  Message,
  Switch,
  Grid,
  Button,
  Radio,
} from '@arco-design/web-react';
import { IconEye, IconQuestionCircle } from '@arco-design/web-react/icon';
import { getAsoulImgsNum } from '../../utils';
import {
  watchStart,
  watchStop,
} from '../../pages/Background/bilibiliRequestV3';
import { LastestVersionTip } from '../../pages/Content/modules/partdown/components/LastestVersionTip';
import { setLive2dEnabled } from '../../pages/Background/contentConfig';
import {
  buildDiagnosticsText,
  downloadTextFile,
  getDiagnosticsFileName,
} from '../../utils/diagnostics';

import ThemeForm from './ThemeForm';

import './index.css';

const Row = Grid.Row;
const Col = Grid.Col;

const ConfigForm = (props: {
  type: 'popup' | 'options';
  // options 页内打开帮助文档：直接切到「插件使用说明」tab，避免重复新开设置页；
  // popup 不传，走 sendMessage 新开 options 页的对应 tab
  onOpenInstruction?: () => void;
}) => {
  const { type, onOpenInstruction } = props;
  const [enableDownload, setEnableDownload] = useState(false);
  const [enableCOIsolation, setEnableCOIsolation] = useState(false);
  const [enableSingleVersion, setEnableSingleVersion] = useState(false);
  const [enableLive2d, setEnableLive2d] = useState(false);
  const [pic, setPic] = useState('');

  const randomPic = async () => {
    try {
      const [{ img }] = await getAsoulImgsNum();
      img && setPic(img);
    } catch (e) {}
  };

  useEffect(() => {
    // type === 'popup' && randomPic();
    chrome.storage.sync.get(
      [
        'enableDownload',
        'enableCOIsolation',
        'enableSingleVersion',
        'enableLive2d',
      ],
      function (result) {
        setEnableDownload(result.enableDownload !== false); // 则默认为true
        setEnableSingleVersion(result.enableSingleVersion !== false); // 则默认为true
        setEnableCOIsolation(Boolean(result.enableCOIsolation));
        setEnableLive2d(Boolean(result.enableLive2d));
      }
    );
  }, [type]);

  const labelColProps: any =
    type === 'popup'
      ? { span: 7, style: { alignItem: 'center' } }
      : { span: 4, style: { textAlign: 'right', alignItem: 'center' } };

  const RowProps: any = { align: 'center' };

  // 打开插件帮助文档：options 页内直接切 tab；popup 中让 background 新开 options 页
  const openInstruction = () => {
    if (onOpenInstruction) {
      onOpenInstruction();
      return;
    }
    chrome.runtime.sendMessage(
      {
        type: 'open-setting-page',
        queryParams: { tab: 'instruction' },
      },
      () => {}
    );
  };

  // 导出最近的失败记录，用户反馈问题时可直接附上
  const handleExportDiagnostics = async () => {
    try {
      const text = await buildDiagnosticsText();
      downloadTextFile(getDiagnosticsFileName(), text);
    } catch (e: any) {
      Message.error('导出失败:' + (e?.toString?.() || `${e}`));
    }
  };

  return (
    <div className="wrapper">
      {pic && (
        <div
          className={'bg'}
          style={{
            background: `url('${pic}')`,
            opacity: 0.15,
          }}
        />
      )}
      <LastestVersionTip style={{ marginBottom: 8 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {type === 'popup' ? (
          <div
            style={{
              position: 'absolute',
              top: 16,
              right: 16,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Tooltip content="导出最近 7 次解析/下载失败记录与本次过程事件">
              <Button
                style={{ padding: 0 }}
                type="text"
                onClick={handleExportDiagnostics}
              >
                导出诊断信息
              </Button>
            </Tooltip>
            <Tooltip content="插件介绍文档(插件报错时，可查看)">
              <Button
                style={{ padding: 0 }}
                onClick={openInstruction}
                type="text"
              >
                《插件使用文档》
              </Button>
            </Tooltip>
          </div>
        ) : (
          <Row {...RowProps}>
            <Col {...labelColProps}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  justifyContent: 'flex-end',
                }}
              >
                <Tooltip content="导出最近 7 次解析/下载失败记录与本次过程事件">
                  <Button
                    style={{ padding: 0 }}
                    type="text"
                    onClick={handleExportDiagnostics}
                  >
                    导出诊断信息
                  </Button>
                </Tooltip>
                <Tooltip content="插件介绍文档(插件报错时，可查看)">
                  <Button
                    style={{ padding: 0 }}
                    onClick={openInstruction}
                    type="text"
                  >
                    《插件使用文档》
                  </Button>
                </Tooltip>
              </div>
            </Col>
          </Row>
        )}

        <Row {...RowProps}>
          <Col {...labelColProps}>
            启动视频下载功能
            <Tooltip content="基本等于整个插件的开关">
              <IconQuestionCircle style={{ strokeWidth: 5, marginLeft: 4 }} />
            </Tooltip>
          </Col>
          <Col span={8}>
            <Switch
              checked={enableDownload}
              style={{ marginLeft: 8 }}
              onChange={(value) => {
                chrome.storage.sync.set({ enableDownload: value }, function () {
                  setEnableDownload(value);
                });
              }}
            />
          </Col>
        </Row>
        <Row {...RowProps}>
          <Col {...labelColProps}>
            視頻切片编译模式
            <Tooltip
              content={
                <div style={{ whiteSpace: 'pre-wrap' }}>
                  {`默认使用单线程模式，单线程稳定\n多线程速度稍快一些，但容易出错（以下）\n“SharedArrayBuffer is not defined” 或\n“Invalid typed array length: undefined” 或\n“could not allocate memory”\n如果使用多线程出错，可以切换为单线程，再测试\n修改后，刷新页面才能生效`}
                </div>
              }
            >
              <IconQuestionCircle
                style={{ color: 'red', strokeWidth: 5, marginLeft: 4 }}
              />
            </Tooltip>
          </Col>
          <Col span={8}>
            <Radio.Group
              style={{ marginLeft: 8 }}
              type="button"
              options={[
                { label: '单线程', value: true },
                { label: '多线程', value: false },
              ]}
              value={enableSingleVersion}
              onChange={(value) => {
                try {
                  chrome.storage.sync.set(
                    { enableSingleVersion: value },
                    function () {
                      setEnableSingleVersion(value);
                    }
                  );
                } catch (e: any) {
                  Message.error('操作失败:' + e?.toString?.() || `${e}`);
                }
              }}
            />
          </Col>
        </Row>
        <Row {...RowProps}>
          <Col {...labelColProps}>
            强制支持编译多线程
            <Tooltip
              content={
                <div style={{ whiteSpace: 'pre-wrap' }}>
                  {
                    '如果就是要使用"视频编译模式多线程" + 出现“SharedArrayBuffer is not defined”报错 时，该配置开启可以解决问题。\n该功能有概率对b站视频页面的浏览造成影响\n若过度卡顿、内容加载失效时，关闭功能即可\n已经打开的视频页面刷新才能生效'
                  }
                </div>
              }
            >
              <IconQuestionCircle
                style={{ color: 'red', strokeWidth: 5, marginLeft: 4 }}
              />
            </Tooltip>
          </Col>
          <Col span={8}>
            <Switch
              style={{ marginLeft: 8 }}
              checked={enableCOIsolation}
              onChange={(value) => {
                try {
                  const action = () => {
                    setEnableCOIsolation(value);
                    chrome.storage.sync.set({ enableCOIsolation: value });
                  };
                  if (value) {
                    watchStart(action);
                  } else {
                    watchStop(action);
                  }
                } catch (e: any) {
                  Message.error('操作失败:' + e?.toString?.() || `${e}`);
                }
              }}
            />
          </Col>
        </Row>
        <Row {...RowProps}>
          <Col {...labelColProps}>
            启动live2d形象
            <Tooltip content={<div>只有向晚、嘉然的模型</div>}>
              <IconQuestionCircle style={{ strokeWidth: 5, marginLeft: 4 }} />
            </Tooltip>
          </Col>
          <Col span={8}>
            <Switch
              style={{ marginLeft: 8 }}
              checked={enableLive2d}
              onChange={async (value) => {
                try {
                  // 注册/注销成功后才落 storage 和翻转开关，
                  // 避免失败导致 UI 状态与实际注入状态不一致
                  await setLive2dEnabled(value);
                  chrome.storage.sync.set({ enableLive2d: value }, function () {
                    setEnableLive2d(value);
                  });
                } catch (e: any) {
                  Message.error('操作失败:' + e?.toString?.() || `${e}`);
                }
              }}
            />
          </Col>
        </Row>
        <Row {...RowProps}>
          <Col {...labelColProps}>插件主题配置</Col>
          {type === 'popup' ? (
            <span
              style={{
                cursor: 'pointer',
                color: '#3491FA',
              }}
              onClick={() => {
                chrome.tabs.create({
                  url: chrome.runtime.getURL('./options.html'),
                });
              }}
            >
              便捷预览配置
              <IconEye />
            </span>
          ) : null}
        </Row>
        <div>
          <ThemeForm type={type} />
        </div>
      </div>
    </div>
  );
};

export default ConfigForm;
