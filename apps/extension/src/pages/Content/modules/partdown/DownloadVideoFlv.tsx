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
import { CSSProperties, useEffect, useRef, useState } from 'react';
import DetailedFetchBlob from './utils/detailed-fetch-blob';
import FLVMetaData from './utils/flvparser/flv-metadata';
import TwentyFourDataView from './utils/twenty-four-dataview';
import FLV from './utils/flvparser/flv';
import {
  accurateTimer,
  avgNumRange,
  downFileToLocal,
  formatTime,
  getVideoHeadByteLength,
} from './utils/common';
import { dau_report, action_report } from '../../../../utils/dataReport';
import { judgeErrMsg, spaceBetweenStyle } from './config';
import { LastestVersionTip } from './components/LastestVersionTip';
import { MyConfetti } from './components/MyConfetti';
import { LargeDownloadWarning } from './components/LargeDownloadWarning';
import { useDownloadDisclaimer } from './hooks/useDownloadDisclaimer';
import '@arco-design/web-react/dist/css/arco.css';
import { addCustomStyle } from '../../../../utils/customStyle';
import { isNumber } from 'lodash';
import { useCostomClick } from '../../../../utils/click';
import { useFnOnce } from '../../../../utils';
import { initFFmpeg } from './utils/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { FFmpeg } from '@ffmpeg/ffmpeg';

// duration 时长，毫秒
const DownloadVideoFlv = (props: {
  streamUrl: string;
  vid: string; // bvid/avid
  duration: number;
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
  enableSingleVersion?: boolean; // 是否开启单线程版本
}) => {
  const {
    streamUrl,
    duration,
    videoTitle,
    theme = {},
    vid: v_id,
    enableSingleVersion,
  } = props;
  const customStyleKey = theme.key || 'as_cut';
  const [visible, setVisible] = useState(false);
  const [hasSharedArrayBuffer, setHasSharedArrayBuffer] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [errOriginMsg, setErrOriginMsg] = useState('');
  const [downloadProcess, setDownloadProcess] = useState(0);
  const [networkSpeed, setNetworkSpeed] = useState(0); // 当前下载速度
  const [downloadNeed, setDownloadNeed] = useState('00:00'); // 下载还需时间
  const [downloading, setDownloading] = useState(false);
  const [multithreaded, setMultithreaded] = useState(true); // 是否开启多线程下载
  const [outPutFileType, setOutPutFileType] = useState('.mp4');
  const [initFfmpegSuccess, setInitFfmpegSuccess] = useState(false);
  const [ffmpegWorker, setFfmpegWorker] = useState<FFmpeg>();
  const [encoding, setEncoding] = useState(false);
  const [encodeProcess, setEncodeProcess] = useState(0);
  const [timeRange, setTimeRange] = useState<number[]>([]);
  const [timestampOptions, setTimestampOptions] = useState<
    { label: string; value: number }[]
  >([]);
  const [flvHead, setFlvHead] = useState<any>();
  const [metadataTag, setMetadataTag] = useState<any>();
  const fileInfo = metadataTag?.config?.second_amf?.arraymap || {};
  const headByteLength = getVideoHeadByteLength(flvHead); // 获取视频文件头信息长度

  const [fileName, setFileName] = useState<string | undefined>(videoTitle);
  const validateFileName = /\S/.test(fileName || '') ? fileName : 'target';
  const { runDownload, disclaimerDialog } = useDownloadDisclaimer();
  const processing = downloading || encoding;

  const [videoEle, setVideoEle] = useState<HTMLVideoElement>();

  const certButtonRef = useRef<any>();

  const flvParse = async (blob: Blob) => {
    let flv: FLV = new FLV(new TwentyFourDataView(await blob.arrayBuffer()));
    return flv;
  };

  const getFlvData = async (
    url: string,
    range?: [number, number],
    onProcess?: (loaded: any, total: any) => void
  ) => {
    let burl = url;
    const partialFLVFromCache: any = undefined;
    if (range?.[0] && range?.[1] && range?.[0] > range?.[1]) return;
    if (range?.[0]) burl += `&bstart=${range[0]}`;
    let opt: any = {
      fetch: window.fetch,
      method: 'GET',
      mode: 'cors',
      cache: 'default',
      referrerPolicy: 'no-referrer-when-downgrade',
      cacheLoaded: partialFLVFromCache ? partialFLVFromCache.size : 0,
      headers: range
        ? {
            Range: `bytes=${range[0] >= 0 ? range[0] : ''}-${
              range[1] >= 0 ? range[1] : ''
            }`,
          }
        : undefined,
    };
    opt.onprogress = (loaded: any, total: any) => {
      onProcess?.(loaded, total);
    };
    opt.onerror = opt.onabort = ({ target, type }: any) => {
      console.log('error', target, type);
    };
    let fch = new DetailedFetchBlob(burl, opt);
    let theBlob = await fch.getBlob();
    return theBlob;
  };

  const getFormatMarkOptions = (times: any) => {
    let result: any = [];
    if (times.length) {
      const list = [...times];
      if (list[0] === list[1]) list.shift();
      result = list.map((seconds) => ({
        label: formatTime(seconds * 1000),
        value: seconds * 1000,
      }));
    }
    setTimestampOptions(result);
  };

  const preHandle = async (url: string) => {
    const totalMin = Math.round(duration / 1000 / 60);
    const endLength = totalMin <= 5 ? 2500 : 2499 + (totalMin - 5) * 250;
    const fileInfoBlob = await getFlvData(url, [0, endLength]);
    const tempFlvHead: any = await flvParse(fileInfoBlob);
    setFlvHead(tempFlvHead);
    const metadataTagObj: any = new FLVMetaData(tempFlvHead.tags[0].tagData);
    getFormatMarkOptions(
      metadataTagObj?.config?.second_amf?.arraymap?.keyframes?.times?.data || []
    ); // 获取特定时间帧的选择
    setMetadataTag(metadataTagObj);

    // 获取视频元素
    const ele: any =
      document.getElementsByClassName('bpx-player-video-wrap')[0]
        ?.children?.[0] ||
      document.getElementsByTagName('bwp-video')[0] ||
      document.getElementsByTagName('video')[0];
    setVideoEle(ele);
  };

  const predictSize = (startTime: number, endTime: number) => {
    const { filepositions, times } = fileInfo?.keyframes || {};
    if (startTime === undefined || endTime === undefined) {
      return '请先选择截取时间点';
    }
    if (startTime >= duration) return '不允许开始时间超出视频长度';
    if (startTime >= endTime) return '不允许结束时间小于等于开始时间';
    const startTimestamp = startTime / 1000;
    const endTimestamp = endTime / 1000;
    if (
      startTime < endTime &&
      times?.data?.length &&
      filepositions?.data?.length
    ) {
      const startIndex =
        times.data.findIndex((num: number) => num > startTimestamp) - 1;
      let endIndex = times.data.findIndex((num: number) => num >= endTimestamp);
      endIndex < 0 && (endIndex = times.length - 1);
      const size =
        filepositions.data[endIndex] -
        filepositions.data[startIndex] +
        headByteLength;
      const sizeMB = size / 1024 / 1024;

      // 计算音频的大小
      const ffmpeg_t =
        Math.min(endTimestamp, times.data[endIndex]) - startTimestamp;
      const musicSizeMB =
        headByteLength / 1024 / 1024 +
        ((fileInfo?.audiodatarate || 0) * ffmpeg_t) / 8 / 1024;

      return (
        <span>
          {sizeMB.toFixed(2) + ' MB'}
          {outPutFileType === '.aac'
            ? `(音频：${musicSizeMB.toFixed(2)} MB)`
            : null}
          <LargeDownloadWarning sizeMB={sizeMB}>
            由于浏览器限制，不建议下载超过1GB的切片，有较大失败概率
          </LargeDownloadWarning>
        </span>
      );
    }

    return '无法预估';
  };

  const downloadPart = async (startTime: number, endTime: number) => {
    const vParams: any = {
      v_id,
      v_start: startTime * 1000,
      v_end: endTime * 1000,
      v_duration: (endTime - startTime) * 1000,
    };
    try {
      const { filepositions, times } = fileInfo?.keyframes || {};
      if (times?.data?.length && filepositions?.data?.length) {
        setDownloading(true);
        const startIndex =
          times.data.findIndex((num: number) => num > startTime) - 1;
        let endIndex = times.data.findIndex((num: number) => num >= endTime);
        endIndex < 0 && (endIndex = times.length - 1);
        const ffmpeg_ss = startTime - times.data[startIndex];
        const ffmpeg_t = Math.min(endTime, times.data[endIndex]) - startTime;
        const dataRange: [number, number] = [
          filepositions.data[startIndex],
          filepositions.data[endIndex] - 1,
        ];
        const totalSize = dataRange[1] - dataRange[0] + 1;
        vParams.v_size = totalSize;
        const totalSizeMB = Math.round(totalSize / 1024 / 1024);
        const threadNum =
          totalSizeMB <= 10
            ? 1
            : totalSizeMB <= 50
            ? 3
            : totalSizeMB <= 250
            ? 5
            : 7; // 0-10M单线程，10-50M三线程，50-250M五线程，250M+七线程
        let downloadSizeList = new Array(threadNum).fill(0);
        const dataRangeList = multithreaded
          ? avgNumRange(dataRange, threadNum)
          : [dataRange];
        const accurateTimerDestory = accurateTimer(
          (() => {
            let lastDownloadSize = 0;
            return () => {
              const downloadSize = downloadSizeList.reduce((a, b) => a + b);
              setNetworkSpeed(
                Math.floor(
                  ((downloadSize - lastDownloadSize) / 1024 / 1024) * 100
                ) / 100
              );
              setDownloadNeed(
                formatTime(
                  Math.round(
                    ((totalSize - downloadSize) /
                      (downloadSize - lastDownloadSize)) *
                      1000
                  )
                )
              );
              setDownloadProcess(Math.round((downloadSize / totalSize) * 100));
              lastDownloadSize = downloadSize;
            };
          })(),
          1000
        );
        action_report({ event: 'download_start', ...vParams });
        const startDownloadTime = new Date().getTime();
        const fileContentBlob = await Promise.all(
          dataRangeList.map((item, index) =>
            getFlvData(streamUrl, item, (loaded: number, total: number) => {
              downloadSizeList[index] = loaded;
            })
          )
        );
        accurateTimerDestory();
        const endDownloadTime = new Date().getTime();
        action_report({
          event: 'download_success',
          ...vParams,
          cost_time: endDownloadTime - startDownloadTime,
        });
        setDownloading(false);
        const targetFile = new Blob([
          new DataView(flvHead.buffer, 0, headByteLength),
          ...fileContentBlob,
        ]);
        if (outPutFileType === '.mp4')
          // 编码mp4
          await encodeVideoMP4(targetFile, vParams);
        else {
          // 编码aac， 提取音频
          await encodeVideoAAC(targetFile, { ffmpeg_ss, ffmpeg_t }, vParams);
        }
        setDownloadProcess(0);
        setEncodeProcess(0);
      }
    } catch (e: any) {
      const originMsg = e?.toString?.() || `${e}`;
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
      action_report({ event: 'download_error', ...vParams, reason: originMsg });
      setDownloading(false);
      setDownloadProcess(0);
      setEncodeProcess(0);
      setVisible(true);
    }
  };

  // 预解析，是否支持索引特定起点、终点
  useEffect(() => {
    preHandle(streamUrl);
    setErrMsg('');
    setErrOriginMsg('');
  }, [streamUrl]);

  // 判断预解析文件头是否有问题
  const judgeVideoHeadLength = () => {
    if (headByteLength === 0) {
      const originMsg = '视频预解析信息出错，截取下载会失败，可向我反馈';
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
    }
  };

  // 编码视频mp4
  const encodeVideoMP4 = async (blob: Blob, vParams: any) => {
    setEncoding(true);
    try {
      const ffmpeg = ffmpegWorker;
      if (!ffmpeg) return;
      const startTime = new Date().getTime();
      await ffmpeg.writeFile('input.flv', await fetchFile(blob));
      await ffmpeg.exec(['-i', 'input.flv', '-c', 'copy', '-y', 'output.mp4']);
      const data = await ffmpeg.readFile('output.mp4');
      const file = new Blob([data as BlobPart], { type: 'video/mp4' });
      downFileToLocal(validateFileName + '.mp4', file);
      const endTime = new Date().getTime();
      action_report({
        ...vParams,
        event: 'save_success',
        file_type: 'mp4',
        cost_time: endTime - startTime,
      });
      setEncoding(false);
      setErrMsg('');
      setErrOriginMsg('');
      certButtonRef?.current?.click?.();
    } catch (e: any) {
      console.log(e);
      const originMsg = e?.toString?.() || `${e}`;
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
      action_report({
        ...vParams,
        event: 'encode_error',
        file_type: 'mp4',
        reason: originMsg,
      });
      setEncoding(false);
      setVisible(true);
    }
  };

  // 编码音频aac
  const encodeVideoAAC = async (
    blob: Blob,
    ffmpegParams: any,
    vParams: any
  ) => {
    setEncoding(true);
    try {
      const { ffmpeg_ss, ffmpeg_t } = ffmpegParams;
      const ffmpeg = ffmpegWorker;
      if (!ffmpeg) return;
      const startTime = new Date().getTime();
      await ffmpeg.writeFile('input.flv', await fetchFile(blob));
      await ffmpeg.exec([
        '-i',
        'input.flv',
        '-ss',
        `${ffmpeg_ss}`,
        '-t',
        `${ffmpeg_t}`,
        '-c',
        'copy',
        '-y',
        'output.aac',
      ]);
      const data = await ffmpeg.readFile('output.aac');
      const file = new Blob([data as BlobPart]);
      downFileToLocal(validateFileName + '.aac', file);
      const endTime = new Date().getTime();
      action_report({
        ...vParams,
        event: 'save_success',
        file_type: 'aac',
        cost_time: endTime - startTime,
      });
      setEncoding(false);
      setErrMsg('');
      setErrOriginMsg('');
      certButtonRef?.current?.click?.();
    } catch (e: any) {
      console.log(e);
      const originMsg = e?.toString?.() || `${e}`;
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
      action_report({
        event: 'encode_error',
        ...vParams,
        file_type: 'aac',
        reason: originMsg,
      });
      setEncoding(false);
      setVisible(true);
    }
  };

  // 初始化 ffmpeg, 仅在打开弹窗时执行一次
  useFnOnce(async () => {
    try {
      const ffmpeg = await initFFmpeg({
        enableSingleVersion,
        onProgress: (e) => {
          setEncodeProcess(Math.round((e?.progress || 0) * 100));
        },
      });
      setFfmpegWorker(ffmpeg);
      setInitFfmpegSuccess(true);
    } catch (error) {
      console.log('ffmpeg init error', error);
      setInitFfmpegSuccess(false);
    }
  }, visible);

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
    if (!visible) {
      setHasSharedArrayBuffer(
        Boolean(enableSingleVersion || window.SharedArrayBuffer)
      );
      judgeVideoHeadLength(); // 判断文件头信息长度非0
      if (!processing) {
        dau_report({ v_id });
        action_report({ event: 'open_panel', v_id });
      }
    }
  };
  const { handleMouseDown, handleMouseUp, handleTouchStart, handleTouchEnd } =
    useCostomClick(shortClickTriggerButton);

  return (
    // @ts-ignore
    <Draggable
      axis="both"
      handle=".as_drag_trigger"
      defaultPosition={{ x: 0, y: 0 }}
    >
      <div style={{ position: 'relative' }}>
        {disclaimerDialog}
        {fileInfo?.keyframes?.filepositions?.data?.length ? (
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
                      alt=""
                      src={theme?.mainImg.src}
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
                      alt=""
                      src={theme.background.src}
                      className={'panel-bg'}
                      style={theme.background.style}
                    />
                  ) : null}
                  <div style={{ height: 32, ...spaceBetweenStyle }}>
                    <div>
                      <span style={{ lineHeight: '32px' }}>
                        起始时间:&nbsp;
                      </span>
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
                      {videoEle ? (
                        <VideoJumpButton
                          time={timeRange[0] / 1000}
                          styleKey={customStyleKey}
                        />
                      ) : null}
                    </div>
                    <div>
                      <span style={{ lineHeight: '32px' }}>
                        结束时间:&nbsp;
                      </span>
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
                      {videoEle ? (
                        <VideoJumpButton
                          time={timeRange[1] / 1000}
                          styleKey={customStyleKey}
                        />
                      ) : null}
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
                    <div>
                      预估大小 ：{predictSize(timeRange[0], timeRange[1])}
                    </div>
                    <Checkbox
                      className={`${customStyleKey}-checkbox`}
                      checked={multithreaded}
                      disabled={processing}
                      onChange={(v) => setMultithreaded(v)}
                    >
                      多线程下载
                      <Tooltip content="开启多线程下载，会提高一定程度速度，开启则采用：0-10M单线程，10-50M三线程，50-250M五线程，250M+七线程">
                        <IconQuestionCircle />
                      </Tooltip>
                    </Checkbox>
                  </div>
                  {errMsg || !hasSharedArrayBuffer ? (
                    <div
                      style={{
                        fontSize: '12px',
                        color: 'red',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {!hasSharedArrayBuffer
                        ? '不支持截取视频处理: SharedArrayBuffer 不支持。'
                        : errMsg}
                      {hasSharedArrayBuffer ? (
                        <Tooltip
                          content={
                            <div style={{ whiteSpace: 'pre-wrap' }}>
                              {errOriginMsg}
                            </div>
                          }
                        >
                          <IconQuestionCircle
                            style={{ color: 'red', marginLeft: 6 }}
                          />
                        </Tooltip>
                      ) : null}
                      <Tooltip
                        content={'插件无法正常工作时，请点击这里查看帮助文档'}
                      >
                        <span
                          className={`${customStyleKey}-text-button`}
                          style={{ marginLeft: 6, fontWeight: '600' }}
                          onClick={() => {
                            chrome.runtime.sendMessage(
                              {
                                type: 'open-setting-page',
                                queryParams: { tab: 'instruction' },
                              },
                              () => {}
                            );
                          }}
                        >
                          帮助文档
                        </span>
                      </Tooltip>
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
                        type="primary"
                        size="small"
                        className={`${customStyleKey}-button`}
                        loading={processing}
                        style={{ borderRadius: 12 }}
                        disabled={
                          !initFfmpegSuccess ||
                          !hasSharedArrayBuffer ||
                          timeRange[0] === undefined ||
                          timeRange[1] === undefined ||
                          timeRange[1] <= timeRange[0]
                        }
                        onClick={() => {
                          const [b, e] = timeRange;
                          if (b >= 0 && e >= 0) {
                            void runDownload(async () => {
                              setVisible(false);
                              await downloadPart(b / 1000, e / 1000);
                            });
                          }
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
                    alt=""
                    src={theme?.fanIcon}
                    style={{
                      height: 42,
                      pointerEvents: 'none',
                      animation: 'bounce-down 1.6s linear infinite',
                    }}
                  />
                ) : (
                  <IconDownload
                    style={{ fontSize: 24, pointerEvents: 'none' }}
                  />
                )
              }
            />
          </Popconfirm>
        ) : null}
        <MyConfetti ref={certButtonRef} />
      </div>
    </Draggable>
  );
};

export default DownloadVideoFlv;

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
      const ms = (Number(s) + Number(m) * 60 + Number(h) * 360) * 1000;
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
        chrome.runtime.sendMessage(
          {
            type: 'video-jump',
            currentTime: time,
          },
          () => {}
        );
      }}
    />
  );
};
