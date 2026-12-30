import {
  Button,
  Checkbox,
  Dropdown,
  Input,
  Menu,
  Popconfirm,
  Progress,
  Select,
  Space,
  Tooltip,
  TimePicker,
} from '@arco-design/web-react';
import {
  IconDownload,
  IconFileVideo,
  IconMoreVertical,
  IconMusic,
  IconQuestionCircle,
  IconSend,
} from '@arco-design/web-react/icon';
import Draggable from 'react-draggable';
import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { isNumber } from 'lodash';
import './index.css';
import { addCustomStyle, calculate2Color } from '../../utils/customStyle';
import { useCostomClick } from '../../utils/click';
import {
  reloadTrigger,
  spaceBetweenStyle,
} from '../../pages/Content/modules/partdown/config';
import { LastestVersionTip } from '../../pages/Content/modules/partdown/components/LastestVersionTip';
import { MyConfetti } from '../../pages/Content/modules/partdown/components/MyConfetti';
import { formatTime } from '../../pages/Content/modules/partdown/utils/common';
import { LocalImgModel } from '../../models/LocalImgModel';
import { normalizeThemeConfig } from '../CustomTheme/utils';

// duration 时长，毫秒
const DownloadVideoView = (props: {
  videoTitle?: string;
  theme: {
    key?: string; // 原标定不同主题，现定死 'as_cut'或不起作用
    primaryColor?: string;
    SecondaryColor?: string;
    fanIcon?: string;
    mainImg?: {
      src?: string;
      style: CSSProperties;
    };
    background?: {
      src?: string;
      style: CSSProperties;
    };
  };
}) => {
  const { videoTitle, theme = {} } = props;
  const customStyleKey = theme.key || 'as_cut';
  const [visible, setVisible] = useState(true);

  const [errMsg, setErrMsg] = useState('');
  const [errOriginMsg, setErrOriginMsg] = useState('');
  const [downloadProcess, setDownloadProcess] = useState(0);
  const [networkSpeed, setNetworkSpeed] = useState(0); // 当前下载速度
  const [downloadNeed, setDownloadNeed] = useState('00:00'); // 下载还需时间
  const [downloading, setDownloading] = useState(false);
  const [multithreaded, setMultithreaded] = useState(true); // 是否开启多线程下载
  const [outPutFileType, setOutPutFileType] = useState('.mp4');
  const [ffmpegWorker, setFfmpegWorker] = useState<any>();
  const [encoding, setEncoding] = useState(false);
  const [encodeProcess, setEncodeProcess] = useState(0);
  const [timeRange, setTimeRange] = useState<number[]>([]);
  const [timestampOptions, setTimestampOptions] = useState<
    { label: string; value: number }[]
  >([]);
  const [flvHead, setFlvHead] = useState<any>();
  const [metadataTag, setMetadataTag] = useState<any>();
  const fileInfo = metadataTag?.config?.second_amf?.arraymap || {};

  const [fileName, setFileName] = useState<string | undefined>(videoTitle);
  const validateFileName = /\S/.test(fileName || '') ? fileName : 'target';
  const processing = downloading || encoding;

  const [videoEle, setVideoEle] = useState<HTMLVideoElement>();

  const certButtonRef = useRef<any>();

  // 更新主题色
  useEffect(() => {
    if (theme.primaryColor) {
      const remove = addCustomStyle(theme.primaryColor, customStyleKey);
      return remove;
    }
  }, [customStyleKey, theme?.primaryColor]);

  // 处理触发按钮长按，短按问题
  const shortClickTriggerButton = () => {
    setVisible(!visible);
  };
  const { handleMouseDown, handleMouseUp, handleTouchStart, handleTouchEnd } =
    useCostomClick(shortClickTriggerButton);

  //主题是白色
  const isThemeWhite = /255, 255, 255/.test(theme?.primaryColor || '');

  return (
    // @ts-ignore
    <Draggable
      axis="both"
      handle=".as_drag_trigger"
      defaultPosition={{ x: 0, y: 0 }}
    >
      <div style={{ position: 'relative' }}>
        <Popconfirm
          icon={null}
          position="tr"
          className={'as-download-panel'}
          style={{ width: 'fit-content', maxWidth: 'unset' }}
          getPopupContainer={(node) => node.parentElement as HTMLElement}
          popupVisible={visible}
          triggerProps={{
            unmountOnExit: false,
            popupStyle: { borderRadius: '25px' },
          }}
          title={
            <div style={{ width: 520, margin: -16 }}>
              <div
                style={{
                  ...spaceBetweenStyle,
                  background: theme?.primaryColor,
                  padding: '10px 16px 8px',
                  fontSize: '16px',
                  fontWeight: 600,
                  borderRadius: '25px 25px 0 0',
                  position: 'relative',
                }}
              >
                <div>
                  视频截取下载
                  <Tooltip content="因视频编码格式，为保证在无需重新编码即可获取到对应片段。所以采取只能从特定的视频关键依赖帧的时间点进行裁剪（加快导出速度）">
                    <IconQuestionCircle
                      style={{ marginLeft: 4, strokeWidth: 5 }}
                    />
                  </Tooltip>
                </div>

                {theme?.mainImg?.src ? (
                  <img
                    crossOrigin="anonymous"
                    src={theme?.mainImg.src}
                    alt={'mainImg'}
                    style={theme?.mainImg.style}
                  />
                ) : null}
              </div>
              <div
                className="as_cut-pannel-content"
                style={{
                  minHeight: 200,
                  padding: '16px 24px',
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                {theme?.background?.src ? (
                  <img
                    crossOrigin="anonymous"
                    alt=""
                    src={theme.background.src}
                    className={'panel-bg'}
                    style={theme.background.style}
                  />
                ) : null}
                <div style={{ height: 32, ...spaceBetweenStyle }}>
                  <div>
                    <span style={{ lineHeight: '32px' }}>起始时间:&nbsp;</span>
                    {outPutFileType === '.mp4' ? (
                      <TimestampSelect
                        placeholder="起始时间"
                        disabled={processing}
                        options={timestampOptions}
                        value={timeRange[0]}
                        onChange={(v: number) => {
                          setTimeRange([v, timeRange[1]]);
                        }}
                      />
                    ) : (
                      <MsTimePicker
                        placeholder="起始时间"
                        disabled={processing}
                        value={timeRange[0]}
                        onChange={(v: number) => {
                          setTimeRange([v, timeRange[1]]);
                        }}
                      />
                    )}
                    <VideoJumpButton
                      time={timeRange[0] / 1000}
                      styleKey={customStyleKey}
                    />
                  </div>
                  <div>
                    <span style={{ lineHeight: '32px' }}>结束时间:&nbsp;</span>
                    {outPutFileType === '.mp4' ? (
                      <TimestampSelect
                        placeholder="结束时间"
                        disabled={processing}
                        options={
                          timeRange[0]
                            ? timestampOptions.filter(
                                (item) => item.value > timeRange[0]
                              )
                            : timestampOptions
                        }
                        value={timeRange[1]}
                        onChange={(v: number) => {
                          setTimeRange([timeRange[0], v]);
                        }}
                      />
                    ) : (
                      <MsTimePicker
                        placeholder="结束时间"
                        disabled={processing}
                        value={timeRange[1]}
                        onChange={(v: number) => {
                          setTimeRange([timeRange[0], v]);
                        }}
                      />
                    )}
                    <VideoJumpButton
                      time={timeRange[1] / 1000}
                      styleKey={customStyleKey}
                    />
                    <Dropdown
                      droplist={
                        <Menu>
                          <Menu.Item key="1">
                            <a href={'#'}>下载完整视频</a>
                            <Tooltip content="下载完整视频暂时支持flv格式">
                              <IconQuestionCircle />
                            </Tooltip>
                          </Menu.Item>
                          <Menu.Item key="2">
                            <a
                              href="https://zimu.live/"
                              target="_blank"
                              rel="noreferrer"
                            >
                              字幕库
                            </a>
                          </Menu.Item>
                          {/* <Menu.Item key="2">
                          <OriginIcon />
                        </Menu.Item> */}
                        </Menu>
                      }
                    >
                      <IconMoreVertical
                        style={{ cursor: 'pointer', marginLeft: 8 }}
                      />
                    </Dropdown>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <div style={{ width: 72 }}>文件名字：</div>
                  <Input
                    value={fileName}
                    disabled={processing}
                    onChange={(v) => setFileName(v)}
                    addAfter={outPutFileType}
                    style={{ flex: 1 }}
                  />
                  <Button
                    disabled={processing}
                    style={{ marginLeft: 6 }}
                    icon={
                      outPutFileType === '.mp4' ? (
                        <IconFileVideo style={{ strokeWidth: 5 }} />
                      ) : (
                        <IconMusic style={{ strokeWidth: 5 }} />
                      )
                    }
                    onClick={() => {
                      setTimeRange([]);
                      setOutPutFileType(
                        outPutFileType === '.mp4' ? '.aac' : '.mp4'
                      );
                    }}
                  />
                </div>
                <div style={{ ...spaceBetweenStyle }}>
                  <div>预估大小</div>
                  <Checkbox
                    className={`${customStyleKey}-checkbox`}
                    checked={multithreaded}
                    disabled={processing}
                    onChange={(v) => setMultithreaded(v)}
                  >
                    多线程下载
                    <Tooltip content="开启多线程下载，会提高一定程度速度，开启则采用：0-20M单线程，20-100M三线程，100M+五线程">
                      <IconQuestionCircle />
                    </Tooltip>
                  </Checkbox>
                </div>
                {errMsg ? (
                  <div
                    style={{
                      fontSize: '12px',
                      color: 'red',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {reloadTrigger(customStyleKey)}
                  </div>
                ) : !downloading && !encoding ? (
                  // 占位
                  <div></div>
                ) : null}
                <LastestVersionTip />
                {downloading ? (
                  <div>
                    <div style={spaceBetweenStyle}>
                      <div>下载进度：【速度：{networkSpeed} MB/s】</div>
                      <div>剩余时间：{downloadNeed}</div>
                    </div>

                    <Progress
                      percent={downloadProcess}
                      color={theme?.primaryColor}
                    />
                  </div>
                ) : null}
                {encoding ? (
                  <div>
                    编译进度：
                    <Progress
                      percent={encodeProcess}
                      color={theme?.SecondaryColor}
                    />
                  </div>
                ) : null}
                <div style={{ textAlign: 'right' }}>
                  <Space>
                    <Button
                      size="small"
                      disabled={processing}
                      style={{ borderRadius: 12 }}
                      onClick={() => {
                        setVisible(false);
                      }}
                    >
                      取消
                    </Button>
                    <Button
                      size="small"
                      type={isThemeWhite ? undefined : 'primary'}
                      className={
                        isThemeWhite ? undefined : `${customStyleKey}-button`
                      }
                      loading={processing}
                      style={{ borderRadius: 12 }}
                      onClick={() => {
                        setVisible(false);
                      }}
                    >
                      确定
                    </Button>
                  </Space>
                </div>
              </div>
            </div>
          }
          onCancel={() => {
            setVisible(false);
          }}
        >
          {processing ? (
            <Progress
              style={{ position: 'absolute', left: -16, top: -16 }}
              showText={false}
              size="large"
              type="circle"
              percent={encoding ? encodeProcess : downloadProcess}
              color={encoding ? theme?.SecondaryColor : theme?.primaryColor}
            />
          ) : null}

          <Button
            className={`${customStyleKey}-button trigger-button as_drag_trigger`}
            style={{
              ...spaceBetweenStyle,
              justifyContent: 'center',
              width: 50,
              height: 50,
            }}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            shape="circle"
            type="primary"
            icon={
              theme?.fanIcon ? (
                <img
                  crossOrigin="anonymous"
                  alt=""
                  src={theme?.fanIcon}
                  style={{
                    height: 42,
                    pointerEvents: 'none',
                    animation: 'bounce-down 1.6s linear infinite',
                  }}
                />
              ) : (
                <IconDownload style={{ fontSize: 24, pointerEvents: 'none' }} />
              )
            }
          />
        </Popconfirm>

        <MyConfetti ref={certButtonRef} />
      </div>
    </Draggable>
  );
};

export default DownloadVideoView;

// 简化格式化处理
const PreviewTheme = ({ theme, style }: any) => {
  const { userImgs } = LocalImgModel.useContainer();

  const handleImg = (src?: string) => {
    if (!src) return undefined;
    if (/^https?:/.test(src)) {
      return src;
    } else if (src.startsWith('chrome-extension://')) {
      return chrome.runtime.getURL(
        src.split('//')[1].split('/').slice(1).join('/')
      );
    } else {
      return userImgs.find((i) => i.name === src)?.src || src;
    }
  };

  // 使用 useMemo 缓存格式化后的主题，避免在渲染过程中重复计算
  const formattedTheme = useMemo(() => {
    const originConfig = theme.theme;
    const config = normalizeThemeConfig({ theme: originConfig }).theme;
    return {
      key: theme.key || 'as_cut',
      primaryColor: config.primaryColor,
      SecondaryColor: config.primaryColor
        ? calculate2Color(config.primaryColor)
        : 'rgba(184,166,217,1)',
      fanIcon: handleImg(config.fanIcon),
      mainImg: {
        src: handleImg(config.mainImg?.src),
        style: {
          position: 'absolute',
          pointerEvents: 'none',
          ...(config.mainImg?.style || {}),
        },
      },
      background: {
        src: handleImg(config.background?.src),
        style: {
          position: 'absolute',
          pointerEvents: 'none',
          ...(config.background?.style || {}),
        },
      },
    };
  }, [theme, userImgs]);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <div
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
        style={{
          position: 'absolute',
          bottom: 24,
          left: 24,
          fontWeight: 400,
          ...(style || {}),
        }}
      >
        <DownloadVideoView videoTitle={theme.label} theme={formattedTheme} />
      </div>
    </div>
  );
};

export { PreviewTheme };

const TimestampSelect = (props: any) => {
  const { value, onChange, options, placeholder, disabled } = props;

  return (
    <Select
      placeholder={placeholder}
      showSearch
      value={value}
      disabled={disabled}
      style={{ width: 115 }}
      getPopupContainer={(node) => node.parentElement as any}
      onChange={onChange}
      filterOption={(inputValue, option) =>
        option.props.children.toLowerCase().indexOf(inputValue.toLowerCase()) >=
        0
      }
    >
      {options.map((item: any) => (
        <Select.Option key={item.value} value={item.value}>
          {item.label}
        </Select.Option>
      ))}
    </Select>
  );
};

const MsTimePicker = (props: any) => {
  const { value, onChange, placeholder, disabled } = props;

  const handleChange = (valueString: string) => {
    if (valueString) {
      const [h, m, s] = valueString.split(':');
      const ms = (Number(s) + Number(m) * 60 + Number(h) * 3600) * 1000;
      onChange?.(ms);
    } else {
      onChange?.();
    }
  };

  return (
    // @ts-ignore
    <TimePicker
      showNowBtn={false}
      disabled={disabled}
      style={{ width: 115 }}
      placeholder={placeholder}
      value={typeof value === 'number' ? formatTime(value, true) : value}
      onChange={handleChange}
      getPopupContainer={(node) => node.parentElement as any}
    />
  );
};

const VideoJumpButton = (props: { time?: number; styleKey?: string }) => {
  const { time, styleKey = 'as_cut' } = props;
  return (
    <Button
      icon={<IconSend />}
      style={{ marginLeft: 6 }}
      type="text"
      className={`${styleKey}-text-button`}
      disabled={!isNumber(time) || isNaN(time)}
      onClick={() => {
        // chrome.runtime.sendMessage(
        //   {
        //     type: 'video-jump',
        //     currentTime: time,
        //   },
        //   () => {}
        // );
      }}
    />
  );
};
