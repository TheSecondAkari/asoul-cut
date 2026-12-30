import {
  Button,
  Checkbox,
  Input,
  Popconfirm,
  Progress,
  Select,
  Space,
  Tooltip,
  TimePicker,
  Result,
  Tag,
  Popover,
  Trigger,
} from '@arco-design/web-react';
import {
  IconBook,
  IconDesktop,
  IconDownload,
  IconFileAudio,
  IconFileVideo,
  IconHistory,
  IconLineHeight,
  IconLocation,
  IconMusic,
  IconQuestionCircle,
  IconSend,
  IconSettings,
  IconThunderbolt,
} from '@arco-design/web-react/icon';
import dayjs from 'dayjs';
import Draggable from 'react-draggable';
import { CSSProperties, ReactNode, useEffect, useRef, useState } from 'react';

import { LastestVersionTip } from './components/LastestVersionTip';
import { MyConfetti } from './components/MyConfetti';
import { CutHistory } from './components/CutHistory';
import { addLocalHistoryItem } from './components/CutHistory/utils';
import {
  getInitSTValue,
  SubTitleTypeSelect,
} from './components/SubTitleSelect';

import { dau_report, action_report } from '../../../../utils/dataReport';
import { addCustomStyle } from '../../../../utils/customStyle';
import { useCostomClick } from '../../../../utils/click';

import {
  accurateTimer,
  avgNumRange,
  downFileToLocal,
  formatTime,
} from './utils/common';
import { getFileData } from './utils/detailed-fetch-blob';
import { mp4Utils } from './utils/mp4Utils';
import { judgeErrMsg, spaceBetweenStyle, reloadTrigger, isDev } from './config';
import { SubTitleBase, useParseSubTitle } from './hooks';
import { useDownloadDisclaimer } from './hooks/useDownloadDisclaimer';
import { DOWNLOAD_WHOLE_INSTRUCTION_URL } from '../../../../components/Instruction';

import '@arco-design/web-react/dist/css/arco.css';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { initFFmpeg } from './utils/ffmpeg';
import { useFnOnce } from '../../../../utils';
import {
  buildDiagnosticsText,
  getDiagnosticsFileName,
  recordDiagnostic,
  saveFailureSnapshot,
  sanitizeUrl,
} from '../../../../utils/diagnostics';
import { MyTips } from './components/MyTips';
import { LargeDownloadWarning } from './components/LargeDownloadWarning';

// import workerUrl from '@ffmpeg/ffmpeg/dist/esm/worker.js?worker&url';

// 音频选择里“不要音频”的哨兵下标；真实音轨下标从 0 开始
const NO_AUDIO_INDEX = -1;

// 因为需要多段编译
const encodeProcessConfig = {
  time: 1,
  total: 1,
  calcul: (process) =>
    (100 * (encodeProcessConfig.time - 1) + process) /
    encodeProcessConfig.total,
};

// 诊断用轨道摘要：只留域名与轨道数，签名地址一律不导出
const getDashSummary = (dash: any) => ({
  videoTracks: dash?.video?.length || 0,
  audioTracks: dash?.audio?.length || 0,
  videoHosts: (dash?.video || []).slice(0, 3).map((item: any) => ({
    id: item?.id,
    base: sanitizeUrl(item?.base_url || item?.baseUrl),
    backup: (item?.backup_url || item?.backupUrl || [])
      .slice(0, 2)
      .map(sanitizeUrl),
  })),
});

// 下载分块请求摘要：能看出失败在哪个域名/端口、哪段 Range、下到多少字节
const getQuestSummary = (quests: any[]) =>
  (quests || []).slice(0, 6).map((item: any) => ({
    url: sanitizeUrl(item?.url),
    range: item?.range,
    loaded: item?.loaded,
    total: item?.total,
    finish: Boolean(item?.finish),
  }));

// duration 时长，毫秒
const DownloadVideo = (props: {
  dash: any;
  vid: string; // bvid/avid
  pNum?: number;
  duration: number;
  videoTitle?: string;
  subTitles?: SubTitleBase[]; // 视频的字幕文件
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
    dash,
    duration,
    videoTitle,
    theme = {},
    vid: v_id,
    pNum,
    subTitles,
  } = props;
  const { enableSingleVersion } = props; // 第一次传入就会确定
  const { runDownload, disclaimerDialog } = useDownloadDisclaimer();
  const customStyleKey = theme.key || 'as_cut';
  const [visible, setVisible] = useState(false);
  const [parseVideoing, setParseVideoing] = useState(false); // 解析视频信息，ing
  const [selectedVideoIndex, setSelectedVideoIndex] = useState(0); // 选中的视频流信息，默认是首个，首个的画质最高
  const [selectedAudioIndex, setSelectedAudioIndex] = useState(0); // 选中的音频流信息，默认是首个，首个的音效最高
  const [selectedSubTitleIndex, setSelectedSubTitleIndex] = useState(0); // 选中的字幕信息，默认是首个
  const [parseError, setParseError] = useState(''); // 解析视频出错信息提示
  const [parseProgress, setParseProgress] = useState(''); // 解析中正在尝试的候选地址进度
  const [hasSharedArrayBuffer, setHasSharedArrayBuffer] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [errOriginMsg, setErrOriginMsg] = useState('');
  const [downloadProcess, setDownloadProcess] = useState(0);
  const [networkSpeed, setNetworkSpeed] = useState(0); // 当前下载速度
  const [downloadNeed, setDownloadNeed] = useState('00:00'); // 下载还需时间
  const [downloading, setDownloading] = useState(false);
  const [multithreaded, setMultithreaded] = useState(true); // 是否开启多线程下载
  const [outPutFileType, setOutPutFileType] = useState('.mp4');
  const [initFfmpegSuccess, setInitFfmpegSuccess] = useState(true); // 默认大家都是能成功的，失败的时候会变成false
  const [encoding, setEncoding] = useState(false);
  const [encodeProcess, setEncodeProcess] = useState(0);
  const calculEncodeProcess = encodeProcessConfig.calcul(encodeProcess);
  const [timeRange, setTimeRange] = useState<number[]>([]);
  const [timestampOptions, setTimestampOptions] = useState<
    { label: string; value: number }[]
  >([]); // video 时间选择框内容, label是时间格式，value是 ms 数字
  const [VideoHeadInfo, setVideoHeadInfo] = useState<any>({});
  const [AudioHeadInfo, setAudioHeadInfo] = useState<any>({});
  const [fileName, setFileName] = useState<string | undefined>(videoTitle);
  const validateFileName = /\S/.test(fileName || '') ? fileName : 'target';
  const processing = downloading || encoding;
  const isExportVideo = outPutFileType === '.mp4';
  const as_cut_audio_key = dash?.audio?.[selectedAudioIndex]?.as_cut_audio_key;
  const audioSuffixName = as_cut_audio_key === 'hifi' ? 'flac' : 'm4a'; // 音频文件后缀名, hifi是flac, 其他是m4a
  const isFlac = audioSuffixName === 'flac';
  const audioFormat = isFlac ? 'flac' : 'mp4';
  const audioMimeType = isFlac ? 'audio/flac' : 'audio/mp4';

  const [subTitleType, setSubTitleType] = useState(getInitSTValue());
  const { subTitleContent, toSrtFile } = useParseSubTitle(
    subTitles?.[selectedSubTitleIndex]
  ); // 尝试获取字幕内容
  const hasSubTitle = Boolean(subTitleContent?.length);

  const [videoEle, setVideoEle] = useState<HTMLVideoElement>();

  const ffmpegRef = useRef<FFmpeg>(); // 当前 ffmpeg 实例（命令式读取，无需触发渲染）
  const certButtonRef = useRef<any>();
  const cutHistoryRef = useRef<any>();

  const [errorRecord, setErrorRecord] = useState<any>(); // 上一次错误记录

  // 设置新实例：先终止旧实例（避免 wasm + worker 泄漏），再保存
  const replaceFfmpeg = (next?: FFmpeg) => {
    const prev = ffmpegRef.current;
    if (prev && prev !== next) {
      try {
        prev.terminate();
      } catch (e) {
        console.log('terminate ffmpeg error', e);
      }
    }
    ffmpegRef.current = next;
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

  // 预处理信息
  const preHandle = async (
    dash: any,
    videoIndex: number = 0,
    audioIndex: number = 0
  ) => {
    try {
      setParseError(''); // 清空解析错误信息记录
      setParseVideoing(true);
      setParseProgress('');
      const onCandidate = (info: any) => {
        setParseProgress(
          `${info.label}：正在尝试第 ${info.index}/${info.total} 个`
        );
      };
      const currentVideoHeadInfo = await mp4Utils.handleDashVideoOrAudio(
        dash?.video?.[videoIndex],
        '视频轨',
        onCandidate
      ); // 处理视频
      const currentAudioHeadInfo = await mp4Utils.handleDashVideoOrAudio(
        dash?.audio?.[audioIndex],
        '音频轨',
        onCandidate
      ); // 处理音频
      setVideoHeadInfo(currentVideoHeadInfo);
      setAudioHeadInfo(currentAudioHeadInfo);
      getFormatMarkOptions(
        currentVideoHeadInfo.chunksMsg.map((item) => item.time)
      ); // 获取特定时间帧的选择
      setParseVideoing(false);
      setParseProgress('');

      // 获取视频元素
      const ele: any =
        document.getElementsByClassName('bpx-player-video-wrap')[0]
          ?.children?.[0] ||
        document.getElementsByTagName('bwp-video')[0] ||
        document.getElementsByTagName('video')[0];
      setVideoEle(ele);
    } catch (e: any) {
      const parseErrMsg =
        typeof e === 'string' ? e : e?.message || e?.toString?.();
      setParseError(parseErrMsg);
      setParseVideoing(false); // 必须复位，否则面板永远停在错误态，只能整页刷新
      console.log('as_cut_error', parseErrMsg);
      saveFailureSnapshot({
        scene: 'parse',
        videoId: v_id,
        pNum,
        pageUrl: window.location.href,
        error: parseErrMsg,
        detail: {
          durationMs: duration,
          selectedVideoIndex,
          selectedAudioIndex,
          ...getDashSummary(dash),
        },
      });
    }
  };

  // 预估片段大小，这里的time是ms
  const predictSize = (startTime: number, endTime: number) => {
    if (startTime === undefined || endTime === undefined) {
      return { text: '请先选择截取时间点', sizeMB: 0 };
    }
    if (startTime >= duration) {
      return { text: '不允许开始时间超出视频长度', sizeMB: 0 };
    }
    if (startTime >= endTime) {
      return { text: '不允许结束时间小于等于开始时间', sizeMB: 0 };
    }

    const getSize = (headInfo) => {
      const { chunksMsg = [], fileHeadLength } = headInfo || {};
      const startTimestamp = startTime / 1000;
      const endTimestamp = endTime / 1000;
      if (chunksMsg.length) {
        let startIndex = chunksMsg.findIndex(
          (item: any) => item.time > startTimestamp
        );
        startIndex > 0 && (startIndex = startIndex - 1);
        let endIndex = chunksMsg.findIndex(
          (item: any) => item.time >= endTimestamp
        );
        endIndex < 0 && (endIndex = chunksMsg.length - 1);
        const size =
          chunksMsg[endIndex].offset -
          chunksMsg[startIndex].offset +
          fileHeadLength;
        return size;
      }
      return 0;
    };

    const audioSizeMB = getSize(AudioHeadInfo) / 1024 / 1024;
    const videoSizeMB = getSize(VideoHeadInfo) / 1024 / 1024;
    const sizeMB = isExportVideo ? videoSizeMB + audioSizeMB : audioSizeMB;

    return { text: sizeMB.toFixed(2) + ' MB', sizeMB };
  };

  // 下载,这里的时间参数是  s 秒
  const downloadPart = async (startTime: number, endTime: number) => {
    setErrMsg(''); // 清空上一次错误的记录
    setErrOriginMsg(''); // 清空上一次错误的记录
    setDownloadProcess(0); // 清空上一次错误的记录
    setEncodeProcess(0); // 清空上一次错误的记录
    setErrorRecord(undefined); // 清空上一次错误的记录
    let accurateTimerDestroy; // 下载进度计时器
    const fetchQuests: any = []; // 记录请求的fetch类，方便操作停止取消等操作
    const actionCutInfo: any = { startTime, endTime };
    const vParams: any = {
      v_id,
      v_start: startTime * 1000,
      v_end: endTime * 1000,
      v_duration: (endTime - startTime) * 1000,
    };
    // 记录一次本地记录start
    const record_v_start = formatTime(startTime * 1000);
    const record_v_end = formatTime(endTime * 1000);
    addLocalHistoryItem({
      key: v_id + '_' + record_v_start + '_' + record_v_end,
      v_id,
      v_start: record_v_start,
      v_end: record_v_end,
      v_title: videoTitle || v_id,
      v_p: pNum,
      urlPath: window.location.pathname,
      c_time: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    });
    setTimeout(() => cutHistoryRef.current?.reFetchHistory(), 0);
    // 记录一次本地记录end
    try {
      setDownloading(true);
      // 计算下载的参数, 如果是video需要有特殊逻辑。因为视频不能随意切片，需要根据关键帧位置来切
      const calculateParams = (headInfo, isVideo?: boolean) => {
        const { chunksMsg = [] } = headInfo || {};
        if (!chunksMsg.length) return { totalSize: 0 }; // 不存在
        let startIndex = chunksMsg.findIndex((item) => item.time > startTime);
        startIndex > 0 && (startIndex = startIndex - 1);
        // 视频画面需要特殊处理，往前一个节点的时候并不能保证100%成功率。留一些处理视频裁剪空间
        if (isVideo) {
          if (startIndex > 3) startIndex -= 3; // 为了成功率，往前取3个
          else startIndex = 0;
        }
        let endIndex = chunksMsg.findIndex((item) => item.time >= endTime);
        endIndex < 0 && (endIndex = chunksMsg.length - 1);
        // 负数只可能出现在“该轨首分片晚于 startTime”时（视频模式起点取自视频分片时间，故只会是音频轨）。
        // 下游没有把它当 0：音频二次裁剪会把起点推后 |ss| 并占用同样多的 -t 预算（音频变短 |ss|），
        // 合并时逐输入归零会抹掉这段偏移，再由 -itsoffset |ss| 推回，两处配合才能首尾都对齐。
        const ffmpeg_ss = Number(
          (startTime - chunksMsg[startIndex].time).toFixed(3)
        );
        const ffmpeg_t = Number(
          (Math.min(endTime, chunksMsg[endIndex].time) - startTime).toFixed(3)
        );
        const dataRange: [number, number] = [
          chunksMsg[startIndex].offset,
          chunksMsg[endIndex].offset - 1,
        ];
        const totalSize = dataRange[1] - dataRange[0] + 1;
        return { dataRange, ffmpeg_ss, ffmpeg_t, totalSize };
      };
      // 根据 导出类型处理 不同操作
      const videoParams: any = calculateParams(
        isExportVideo ? VideoHeadInfo : {},
        true
      );
      const audioParams: any = calculateParams(AudioHeadInfo);

      vParams.v_size = isExportVideo
        ? videoParams.totalSize + audioParams.totalSize
        : audioParams.totalSize; // 上报用的参数
      const totalSizeMB = Math.round(
        isExportVideo
          ? videoParams.totalSize / 1024 / 1024
          : audioParams.totalSize / 1024 / 1024
      ); // 仅用来判断多线程数量
      const threadNum = !multithreaded
        ? 1
        : totalSizeMB <= 20
        ? 1
        : totalSizeMB <= 100
        ? 3
        : 5; // 0-20M单线程，20-100M三线程，100M+五线程
      const dataRange = isExportVideo
        ? (videoParams.dataRange as any)
        : (audioParams.dataRange as any);
      const dataRangeList = multithreaded
        ? avgNumRange(dataRange, threadNum)
        : [dataRange];
      actionCutInfo.videoParams = videoParams; // 记录当前切割信息，如果出错，则临时保存出来
      actionCutInfo.audioParams = audioParams; // 记录当前切割信息，如果出错，则临时保存出来
      actionCutInfo.vParams = vParams; // 记录当前切割信息，如果出错，则临时保存出来
      // console.log('actionCutInfo', actionCutInfo);
      action_report({ event: 'download_start', ...vParams });
      const startDownloadTime = new Date().getTime();
      const originReqs = dataRangeList.map((item, index) =>
        getFileData({
          url: isExportVideo ? VideoHeadInfo.base_url : AudioHeadInfo.base_url,
          range: item,
          breakpointRetry: true,
          fetchQuests,
        })
      ); // 创建请求列表，视频流或者音频流
      const videoHasAudio =
        isExportVideo &&
        selectedAudioIndex >= 0 &&
        !!audioParams.dataRange?.length; // 视频 并且 有音频（选了“不要音频”则不下载音频）
      actionCutInfo.videoHasAudio = videoHasAudio; // 记录当前切割信息，如果出错，则临时保存出来
      const allPromise = videoHasAudio
        ? [
            ...originReqs,
            getFileData({
              url: AudioHeadInfo.base_url,
              range: audioParams.dataRange,
              breakpointRetry: true,
              fetchQuests,
            }),
          ] // 如果是 画面 + 音频，则最后添加音频的获取
        : originReqs;
      const calculateLoaded = () =>
        fetchQuests.reduce((pre, fetchItem) => pre + fetchItem.loaded, 0);
      accurateTimerDestroy = accurateTimer(
        (() => {
          let lastDownloadSize = calculateLoaded();
          return () => {
            const downloadSize = calculateLoaded();
            setNetworkSpeed(
              Math.floor(
                ((downloadSize - lastDownloadSize) / 1024 / 1024) * 100
              ) / 100
            );
            setDownloadNeed(
              formatTime(
                Math.round(
                  ((vParams.v_size - downloadSize) /
                    (downloadSize - lastDownloadSize)) *
                    1000
                )
              )
            );
            setDownloadProcess(
              Math.round((downloadSize / vParams.v_size) * 100)
            );
            lastDownloadSize = downloadSize;
          };
        })(),
        1000
      );
      setErrorRecord({ actionCutInfo, questQueue: fetchQuests }); //? 保存出来给暂停按钮使用;
      const fileContentBlob: any[] = await Promise.all(allPromise);
      accurateTimerDestroy();
      const endDownloadTime = new Date().getTime();
      setDownloading(false);
      if (fetchQuests.every((item) => item.finish)) {
        action_report({
          event: 'download_success',
          ...vParams,
          cost_time: endDownloadTime - startDownloadTime,
        });
        if (isExportVideo) {
          // 编码mp4
          await encodeVideoMP4(
            {
              video: {
                fileBlob: new Blob([
                  VideoHeadInfo.fileHeadBlob,
                  ...(videoHasAudio
                    ? fileContentBlob.slice(0, threadNum)
                    : fileContentBlob),
                ]),
                ffmpeg_ss: videoParams.ffmpeg_ss, // 用的是距离视频起点的偏移时间
                ffmpeg_t: videoParams.ffmpeg_t,
              },
              audio: videoHasAudio
                ? {
                    fileBlob: new Blob([
                      AudioHeadInfo.fileHeadBlob,
                      fileContentBlob[threadNum],
                    ]),
                    ffmpeg_ss: audioParams.ffmpeg_ss, // 用的是距离切片起点的偏移时间
                    ffmpeg_t: audioParams.ffmpeg_t,
                  }
                : ({} as any),
              subTitle:
                hasSubTitle && subTitleType === '2'
                  ? {
                      fileBlob: toSrtFile(startTime, endTime),
                      saveSeparately: true,
                    }
                  : {},
            },
            vParams
          );
        } else {
          // 编码m4a， 提取音频
          const targetFile = new Blob([
            AudioHeadInfo.fileHeadBlob,
            ...fileContentBlob,
          ]);
          await encodeVideoAAC(
            targetFile,
            {
              ffmpeg_ss: audioParams.ffmpeg_ss,
              ffmpeg_t: audioParams.ffmpeg_t,
            },
            vParams
          );
        }
        setDownloadProcess(0);
        setEncodeProcess(0);
        setErrorRecord(undefined); // 处理失败时保存队列出来待用
      }
    } catch (e: any) {
      accurateTimerDestroy?.(); // 停止下载进度计时器
      const originMsg = e?.toString?.() || `${e}`;
      const isEcodeError = /as_cut编译视频失败/.test(originMsg);
      if (!isEcodeError) {
        fetchQuests.forEach((item: any) => item?.abort?.()); // 停止所有请求
        setErrOriginMsg(originMsg);
        setErrMsg(judgeErrMsg(originMsg));
        action_report({
          event: 'download_error',
          ...vParams,
          reason: originMsg,
        });
      }
      setErrorRecord({ actionCutInfo, questQueue: fetchQuests }); // 处理失败时保存队列出来待用
      setDownloading(false);
      setEncodeProcess(0);
      setVisible(true);
      saveFailureSnapshot({
        scene: isEcodeError ? 'encode' : 'download',
        videoId: v_id,
        pNum,
        pageUrl: window.location.href,
        error: originMsg,
        detail: {
          phase: isEcodeError ? 'encode' : 'download',
          encodeProcess,
          range: { startTime, endTime },
          exportVideo: isExportVideo,
          v_size: vParams?.v_size,
          multithreaded,
          // 解析成功后 base_url 会被替换成真正可用的地址，这里记的是下载实际用的那条
          actualVideo: sanitizeUrl(VideoHeadInfo?.base_url),
          actualAudio: sanitizeUrl(AudioHeadInfo?.base_url),
          threads: fetchQuests.length,
          online: navigator.onLine,
          quests: getQuestSummary(fetchQuests),
          cutInfo: {
            video: actionCutInfo.videoParams,
            audio: actionCutInfo.audioParams,
          },
          ...getDashSummary(dash),
        },
      });
    }
  };

  // 接着重试上一次失败的处理， 断点重试， 直接重试执行即可
  const handleRequestQueue = async () => {
    const { actionCutInfo, questQueue } = errorRecord;
    let accurateTimerDestroy;
    try {
      const {
        startTime,
        endTime,
        videoParams,
        audioParams,
        videoHasAudio,
        vParams,
      } = actionCutInfo;
      setErrMsg(''); // 清空上一次错误的记录
      setErrOriginMsg(''); // 清空上一次错误的记录
      setDownloading(true); // 执行上次失败记录的questQueue
      const calculateLoaded = () =>
        questQueue.reduce((pre, fetchItem) => pre + fetchItem.loaded, 0);
      accurateTimerDestroy = accurateTimer(
        (() => {
          let lastDownloadSize = calculateLoaded();
          return () => {
            const downloadSize = calculateLoaded();
            setNetworkSpeed(
              Math.floor(
                ((downloadSize - lastDownloadSize) / 1024 / 1024) * 100
              ) / 100
            );
            setDownloadNeed(
              formatTime(
                Math.round(
                  ((vParams.v_size - downloadSize) /
                    (downloadSize - lastDownloadSize)) *
                    1000
                )
              )
            );
            setDownloadProcess(
              Math.round((downloadSize / vParams.v_size) * 100)
            );
            lastDownloadSize = downloadSize;
          };
        })(),
        1000
      );
      // action_report({ event: 'download_start', ...vParams });

      const threadNum = questQueue.length - 1;
      const allPromise = questQueue.map((item) => item.retry());
      const fileContentBlob: any[] = await Promise.all(allPromise);
      accurateTimerDestroy?.();
      setDownloading(false);
      if (questQueue.every((item) => item.finish)) {
        if (isExportVideo) {
          // 编码mp4
          await encodeVideoMP4({
            video: {
              fileBlob: new Blob([
                VideoHeadInfo.fileHeadBlob,
                ...(videoHasAudio
                  ? fileContentBlob.slice(0, threadNum)
                  : fileContentBlob),
              ]),
              ffmpeg_ss: videoParams.ffmpeg_ss,
              ffmpeg_t: videoParams.ffmpeg_t,
            },
            audio: videoHasAudio
              ? {
                  fileBlob: new Blob([
                    AudioHeadInfo.fileHeadBlob,
                    fileContentBlob[threadNum],
                  ]),
                  ffmpeg_ss: audioParams.ffmpeg_ss,
                  ffmpeg_t: audioParams.ffmpeg_t,
                }
              : ({} as any),
            subTitle:
              hasSubTitle && subTitleType === '2'
                ? {
                    fileBlob: toSrtFile(startTime, endTime),
                    saveSeparately: true,
                  }
                : {},
          });
        } else {
          // 编码m4a， 提取音频
          const targetFile = new Blob([
            AudioHeadInfo.fileHeadBlob,
            ...fileContentBlob,
          ]);
          await encodeVideoAAC(targetFile, {
            ffmpeg_ss: audioParams.ffmpeg_ss,
            ffmpeg_t: audioParams.ffmpeg_t,
          });
        }
        setDownloadProcess(0);
        setEncodeProcess(0);
        setErrorRecord(undefined);
      }
    } catch (e: any) {
      accurateTimerDestroy?.(); // 停止下载进度计时器
      const originMsg = e?.toString?.() || `${e}`;
      const isEcodeError = /as_cut编译视频失败/.test(originMsg);
      if (!isEcodeError) {
        questQueue?.forEach?.((item: any) => item?.abort?.()); // 停止所有请求
        setErrOriginMsg(originMsg);
        setErrMsg(judgeErrMsg(originMsg));
      }
      // action_report({ event: 'download_error', ...vParams, reason: originMsg });
      setDownloading(false);
      setVisible(true);
      recordDiagnostic('download', `断点重试失败 ${originMsg}`);
      saveFailureSnapshot({
        scene: /as_cut编译视频失败/.test(originMsg) ? 'encode' : 'download',
        videoId: v_id,
        pNum,
        pageUrl: window.location.href,
        error: `[断点重试] ${originMsg}`,
        detail: {
          phase: 'retry',
          actualVideo: sanitizeUrl(VideoHeadInfo?.base_url),
          actualAudio: sanitizeUrl(AudioHeadInfo?.base_url),
          quests: getQuestSummary(questQueue),
          ...getDashSummary(dash),
        },
      });
    }
  };

  // 预解析，是否支持索引特定起点、终点
  const preHandleTrigger = () => {
    setErrorRecord(undefined); // 清空上一次错误的记录
    setErrMsg('');
    setErrOriginMsg('');
    if (dash?.video?.[selectedVideoIndex]) {
      preHandle(dash, selectedVideoIndex, selectedAudioIndex);
    }
  };
  useEffect(() => {
    preHandleTrigger(); // 最开始的方法
  }, [dash, selectedVideoIndex, selectedAudioIndex]);

  // 导出诊断信息给用户反馈：只含域名、错误与过程事件，不含签名地址
  const handleExportDiagnostics = async () => {
    try {
      const text = await buildDiagnosticsText();
      downFileToLocal(
        getDiagnosticsFileName(),
        new Blob([text], { type: 'text/plain;charset=utf-8' })
      );
    } catch (e) {
      console.log('as_cut_export_diagnostics_error', e);
    }
  };

  // 判断预解析文件头是否有问题
  const judgeVideoHeadLength = () => {
    if (VideoHeadInfo.fileHeadLength === 0) {
      const originMsg = '视频预解析信息出错，截取下载会失败，可向我反馈';
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
    }
  };

  // 检测 FLAC 音频并切换到单线程版本
  const ensureSingleThreadForFlac = async () => {
    if (isFlac && !enableSingleVersion) {
      // console.log('检测到 FLAC 音频，切换到单线程版本以避免多线程卡住问题');
      try {
        const ffmpeg = await initFFmpeg({
          enableSingleVersion: true,
          onProgress: (e) => {
            setEncodeProcess(Math.round((e?.progress || 0) * 100));
          },
        });
        replaceFfmpeg(ffmpeg); // 切换前终止旧的多线程实例，避免泄漏
        return ffmpeg;
      } catch (error) {
        console.error('切换到单线程版本失败:', error);
        throw error;
      }
    }
    return ffmpegRef.current;
  };

  // 编码视频mp4
  const encodeVideoMP4 = async (
    cParams: {
      video: {
        fileBlob: Blob;
        ffmpeg_ss: number;
        ffmpeg_t: number;
      };
      audio: {
        fileBlob: Blob;
        ffmpeg_ss: number;
        ffmpeg_t: number;
      };
      subTitle?: {
        fileBlob?: Blob;
        saveSeparately?: boolean; // 单独保存字幕，以srt文件格式， 默认使用单独保存
        // ? softCode?: boolean; // 软字幕, 意义不大
        // ? hardCode?: boolean; // 硬字幕, 需要重编译，耗时、耗性能，实在不值得。
      };
    },
    vParams?: any
  ) => {
    let ffmpeg = ffmpegRef.current;
    if (!ffmpeg) return;

    // 检测 FLAC 音频，如果是 FLAC 且当前是多线程版本，则切换到单线程版本
    ffmpeg = await ensureSingleThreadForFlac();
    if (!ffmpeg) return;

    setEncoding(true);
    try {
      const { video, audio, subTitle } = cParams || {};
      const saveSubTitle = Boolean(
        subTitle?.fileBlob && subTitle.saveSeparately
      );
      const hasAudio = Boolean(audio?.fileBlob);
      encodeProcessConfig.time = 1; // 初始化第几次编译
      encodeProcessConfig.total = hasAudio ? 4 : 1;

      const startTime = new Date().getTime();
      if (hasAudio) {
        await ffmpeg.writeFile('inputA.m4s', await fetchFile(audio.fileBlob));
        // 预处理音频 - 使用统一的输出格式
        await ffmpeg.exec([
          '-i',
          'inputA.m4s',
          ...(isFlac ? [] : ['-c', 'copy']), // hifi的flac默认处理，其他默认copy
          '-y',
          `-f`,
          audioFormat,
          `middleA.${audioSuffixName}`,
        ]);
        await ffmpeg.deleteFile('inputA.m4s');
        encodeProcessConfig.time = 2;
        // 二次处理音频。ffmpeg_ss 为负时（音频首分片晚于起点）不是当作 0：
        // -ss 会把起点推后 |ss| 并占用同样多的 -t 预算，等价于“窗口内音频本来就只有这么长”。
        // 这段偏移在合并时会被逐输入归零抹平，最终靠合并阶段的 -itsoffset 补回，见下方注释。
        await ffmpeg.exec([
          '-i',
          `middleA.${audioSuffixName}`,
          '-ss',
          `${audio.ffmpeg_ss}`,
          '-t',
          `${audio.ffmpeg_t}`,
          '-c',
          'copy',
          '-y',
          '-f',
          audioFormat,
          `output.${audioSuffixName}`,
        ]);
        await ffmpeg.deleteFile(`middleA.${audioSuffixName}`);
        encodeProcessConfig.time = 3;
        await ffmpeg.writeFile('inputV.m4s', await fetchFile(video.fileBlob));
        // 预处理视频 - 先转换为完整MP4，再精确裁剪
        // 第一步：把m4s转换为完整MP4
        await ffmpeg.exec([
          '-i',
          'inputV.m4s',
          '-c',
          'copy',
          '-y',
          'tempV.mp4',
        ]);
        await ffmpeg.deleteFile('inputV.m4s');
        // 第二步：对完整MP4进行精确裁剪
        await ffmpeg.exec([
          '-ss',
          `${video.ffmpeg_ss}`,
          '-i',
          'tempV.mp4',
          '-t',
          `${video.ffmpeg_t}`,
          '-c',
          'copy',
          '-y',
          'middleV.mp4',
        ]);
        await ffmpeg.deleteFile('tempV.mp4');
        encodeProcessConfig.time = 4;
        // 合并
        // 音频首分片晚于起点时，音频二次裁剪已把它整体推后 |ss| 秒（内容也少了 |ss| 秒），
        // 但多输入合流默认按每个输入各自归零，会把这段偏移吃掉；这里用 -itsoffset 再推后 |ss|，
        // 开头留出无音频段，使音频与从起点开始的视频对齐。去掉它音频会提前 |ss| 秒。
        await ffmpeg.exec([
          '-i',
          'middleV.mp4',
          ...(audio.ffmpeg_ss < 0
            ? ['-itsoffset', `${Math.abs(audio.ffmpeg_ss)}`] // 仅音频晚于起点时需要延后
            : []),
          '-i',
          `output.${audioSuffixName}`,
          '-c:v',
          'copy',
          ...(isFlac
            ? ['-c:a', 'aac', '-b:a', '320k'] // hifi的flac需要处理为aac
            : ['-c:a', 'copy']), // 其他默认copy
          '-y',
          'output.mp4',
        ]);
        await ffmpeg.deleteFile('middleV.mp4');
        await ffmpeg.deleteFile(`output.${audioSuffixName}`);
      } else {
        await ffmpeg.writeFile('inputV.m4s', await fetchFile(video.fileBlob));
        // 纯视频输出 - 先转换为完整MP4，再精确裁剪
        // 第一步：把m4s转换为完整MP4
        await ffmpeg.exec([
          '-i',
          'inputV.m4s',
          '-c',
          'copy',
          '-y',
          'tempV.mp4',
        ]);
        await ffmpeg.deleteFile('inputV.m4s');
        // 第二步：对完整MP4进行精确裁剪
        await ffmpeg.exec([
          '-ss',
          `${video.ffmpeg_ss}`,
          '-i',
          'tempV.mp4',
          '-t',
          `${video.ffmpeg_t}`,
          '-c',
          'copy',
          '-y',
          'output.mp4',
        ]);
        await ffmpeg.deleteFile('tempV.mp4');
      }
      const data = await ffmpeg.readFile('output.mp4');
      const file = new Blob([data as BlobPart], { type: 'video/mp4' });
      saveSubTitle &&
        downFileToLocal(validateFileName + '.srt', subTitle?.fileBlob);
      downFileToLocal(validateFileName + '.mp4', file);
      await ffmpeg.deleteFile('output.mp4');
      const endTime = new Date().getTime();
      vParams &&
        action_report({
          ...vParams,
          event: 'save_success',
          file_type: 'mp4',
          cost_time: endTime - startTime,
        });
      setEncoding(false);
      setEncodeProcess(0);
      setErrMsg('');
      setErrOriginMsg('');
      certButtonRef?.current?.click?.();
    } catch (e: any) {
      console.log(e);
      const originMsg = e?.toString?.() || `${e}`;
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
      vParams &&
        action_report({
          ...vParams,
          event: 'encode_error',
          file_type: 'mp4',
          reason: originMsg,
        });
      setEncoding(false);
      setEncodeProcess(0);
      setVisible(true);
      throw Error(`as_cut编译视频失败，${originMsg}`);
    }
  };

  // 编码音频
  const encodeVideoAAC = async (
    blob: Blob,
    ffmpegParams: any,
    vParams?: any
  ) => {
    let ffmpeg = ffmpegRef.current;
    if (!ffmpeg) return;

    // 检测 FLAC 音频，如果是 FLAC 且当前是多线程版本，则切换到单线程版本
    ffmpeg = await ensureSingleThreadForFlac();
    if (!ffmpeg) return;

    setEncoding(true);
    try {
      const { ffmpeg_ss, ffmpeg_t } = ffmpegParams;
      encodeProcessConfig.time = 1; // 初始化第几次编译
      encodeProcessConfig.total = 2;
      const startTime = new Date().getTime();

      ffmpeg.writeFile('input.m4s', await fetchFile(blob));
      await ffmpeg.exec([
        '-i',
        'input.m4s',
        ...(isFlac ? [] : ['-c', 'copy']), // hifi的flac默认处理，其他默认copy
        '-y',
        '-f',
        audioFormat,
        `middle.${audioSuffixName}`,
      ]);
      await ffmpeg.deleteFile('input.m4s');
      encodeProcessConfig.time = 2; // 初始化第几次编译
      await ffmpeg.exec([
        '-i',
        `middle.${audioSuffixName}`,
        '-ss',
        `${ffmpeg_ss}`,
        '-t',
        `${ffmpeg_t}`,
        ...(isFlac ? [] : ['-c', 'copy']),
        '-y',
        '-f',
        audioFormat,
        `output.${audioSuffixName}`,
      ]);
      await ffmpeg.deleteFile(`middle.${audioSuffixName}`);
      const data = await ffmpeg.readFile(`output.${audioSuffixName}`);
      const file = new Blob([data as BlobPart], { type: audioMimeType });
      downFileToLocal(validateFileName + `.${audioSuffixName}`, file);
      await ffmpeg.deleteFile(`output.${audioSuffixName}`);
      const endTime = new Date().getTime();
      vParams &&
        action_report({
          ...vParams,
          event: 'save_success',
          file_type: audioSuffixName,
          cost_time: endTime - startTime,
        });
      setEncoding(false);
      setEncodeProcess(0);
      setErrMsg('');
      setErrOriginMsg('');
      certButtonRef?.current?.click?.();
    } catch (e: any) {
      console.log(e);
      const originMsg = e?.toString?.() || `${e}`;
      setErrOriginMsg(originMsg);
      setErrMsg(judgeErrMsg(originMsg));
      vParams &&
        action_report({
          event: 'encode_error',
          ...vParams,
          file_type: audioSuffixName,
          reason: originMsg,
        });
      setEncoding(false);
      setEncodeProcess(0);
      setVisible(true);
      throw Error(`as_cut编译视频失败，${originMsg}`);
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
      replaceFfmpeg(ffmpeg);
      setInitFfmpegSuccess(true);
    } catch (error) {
      console.log('ffmpeg init error', error);
      setInitFfmpegSuccess(false);
    }
  }, visible);

  // 组件卸载时（如 B 站切视频页导致 remount）终止 ffmpeg，释放 wasm + worker
  useEffect(() => {
    return () => {
      const ffmpeg = ffmpegRef.current;
      if (ffmpeg) {
        try {
          ffmpeg.terminate();
        } catch (e) {
          console.log('terminate ffmpeg on unmount error', e);
        }
        ffmpegRef.current = undefined;
      }
    };
  }, []);

  // 更新主题色
  useEffect(() => {
    if (theme.primaryColor) {
      const remove = addCustomStyle(theme.primaryColor, customStyleKey);
      return remove;
    }
  }, [customStyleKey, theme?.primaryColor]);

  // 处理触发按钮长按，短按问题
  const shortClickTriggerButton = () => {
    if (visible) cutHistoryRef.current?.setVisible(false);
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

  // 获取当前视频进度条时间
  const getSelectedTime = (end?: boolean) => {
    // 获取视频元素
    const ele: any =
      document.getElementsByClassName('bpx-player-video-wrap')[0]
        ?.children?.[0] ||
      document.getElementsByTagName('bwp-video')[0] ||
      document.getElementsByTagName('video')[0];
    if (ele) {
      const videoCurrentMs = Math.floor(ele.currentTime * 1000);
      if (isExportVideo) {
        const index = end
          ? timestampOptions.findIndex((i) => i.value >= videoCurrentMs)
          : timestampOptions.findIndex((i) => i.value > videoCurrentMs) - 1;
        return timestampOptions[index]?.value;
      } else {
        return videoCurrentMs;
      }
    }
  };

  //主题是白色
  const isThemeWhite = /255, 255, 255/.test(theme?.primaryColor || '');

  const audioQualitySelect = (
    <Select
      size="small"
      disabled={processing}
      value={selectedAudioIndex}
      onChange={(v: number) => {
        setSelectedAudioIndex(v);
      }}
      getPopupContainer={(node) => node.parentNode as any}
    >
      {!dash?.audio?.length ? (
        <Select.Option value={0}>无</Select.Option>
      ) : (
        [
          ...dash.audio.map((item, index) => {
            const { codecs, bandwidth, as_cut_audio_key } = item;
            return (
              <Select.Option key={index} value={index}>
                <Tag
                  size="small"
                  color={(!isThemeWhite && theme?.primaryColor) || 'gold'}
                >
                  {as_cut_audio_key || 'm4a'}
                  {isExportVideo && as_cut_audio_key === 'hifi' ? (
                    <Tooltip
                      content={
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                          }}
                        >
                          <div>
                            hifi的音频文件flac无法直接合并到mp4里面，所以会编译成aac
                            320K的处理，会有些许音质的影响
                          </div>
                          <div>
                            如果想要无损的flac文件可以切换为音频单独下载
                          </div>
                        </div>
                      }
                    >
                      <IconQuestionCircle
                        style={{ marginLeft: 4, strokeWidth: 5 }}
                      />
                    </Tooltip>
                  ) : null}
                </Tag>
                {` 质量:${bandwidth}; 编码:${codecs}`}
              </Select.Option>
            );
          }),
          // 纯画面导出：不下载也不合并音频，仅视频模式可用
          ...(isExportVideo
            ? [
                <Select.Option key="no-audio" value={NO_AUDIO_INDEX}>
                  不要音频
                </Select.Option>,
              ]
            : []),
        ]
      )}
    </Select>
  );

  const sizePrediction = predictSize(timeRange[0], timeRange[1]);

  return (
    // @ts-ignore
    <Draggable
      axis="both"
      handle=".as_drag_trigger"
      defaultPosition={{ x: 0, y: 0 }}
    >
      <div style={{ position: 'relative' }}>
        {disclaimerDialog}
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
              {parseVideoing || parseError ? (
                <Result
                  status={null}
                  icon={
                    <img
                      crossOrigin="anonymous"
                      style={{
                        width: '50px',
                        height: '50px',
                        animation: parseError
                          ? undefined
                          : 're-loading 1.6s linear infinite',
                      }}
                      src={chrome.runtime.getURL(
                        './public/assets/eileen_loading.gif'
                      )}
                      alt="解析视频信息ing"
                    />
                  }
                  title={
                    parseError ? '解析视频信息出错' : '解析视频信息，请稍等ing'
                  }
                  subTitle={parseError || parseProgress || undefined}
                  extra={
                    parseError ? (
                      <div
                        style={{
                          display: 'flex',
                          gap: 8,
                          justifyContent: 'center',
                        }}
                      >
                        <Button size="small" onClick={() => preHandleTrigger()}>
                          重新解析
                        </Button>
                        <Button size="small" onClick={handleExportDiagnostics}>
                          导出诊断信息
                        </Button>
                      </div>
                    ) : undefined
                  }
                />
              ) : (
                <>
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
                    <div style={{ marginLeft: 6, color: 'rgb(0 0 0 / 60%)' }}>
                      <Tooltip content="为保证在无需重新编码即可获取到对应片段，所以采取只能从特定的视频关键依赖帧的时间点进行裁剪（加快导出速度）">
                        <span>视频截取下载</span>
                      </Tooltip>
                    </div>

                    {theme?.mainImg?.src ? (
                      <img
                        crossOrigin="anonymous"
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
                        crossOrigin="anonymous"
                        alt=""
                        src={theme.background.src}
                        className={'panel-bg'}
                        style={theme.background.style}
                      />
                    ) : null}
                    <div
                      style={{
                        height: 32,
                        marginBottom: 12,
                        ...spaceBetweenStyle,
                      }}
                    >
                      <div>
                        <span style={{ lineHeight: '32px' }}>起始：</span>
                        {isExportVideo ? (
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
                          <LittleIconButton
                            tooltip="读取视频当前时间"
                            icon={<IconLocation />}
                            disabled={processing}
                            styleKey={customStyleKey}
                            onClick={() => {
                              const v = getSelectedTime();
                              typeof v === 'number' &&
                                setTimeRange([v, timeRange[1]]);
                            }}
                          />
                        ) : null}
                        {videoEle ? (
                          <LittleIconButton
                            tooltip="视频跳转至选中时间"
                            icon={<IconSend />}
                            disabled={
                              processing || typeof timeRange[0] !== 'number'
                            }
                            styleKey={customStyleKey}
                            onClick={() => {
                              console.log('尝试跳转时间', timeRange[0] / 1000);
                              if (videoEle)
                                videoEle.currentTime = timeRange[0] / 1000;
                            }}
                          />
                        ) : null}
                      </div>
                      <div>
                        <span style={{ lineHeight: '32px' }}>结束：</span>
                        {isExportVideo ? (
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
                          <LittleIconButton
                            tooltip="读取视频当前时间"
                            icon={<IconLocation />}
                            disabled={processing}
                            styleKey={customStyleKey}
                            onClick={() => {
                              const v = getSelectedTime(true);
                              typeof v === 'number' &&
                                setTimeRange([timeRange[0], v]);
                            }}
                          />
                        ) : null}
                        {videoEle ? (
                          <LittleIconButton
                            tooltip="视频跳转至选中时间"
                            icon={<IconSend />}
                            disabled={
                              processing || typeof timeRange[1] !== 'number'
                            }
                            styleKey={customStyleKey}
                            onClick={() => {
                              console.log('尝试跳转时间', timeRange[0] / 1000);
                              if (videoEle)
                                videoEle.currentTime = timeRange[1] / 1000;
                            }}
                          />
                        ) : null}
                        <LittleIconButton
                          tooltip="选中视频总时长"
                          icon={
                            <div style={{ position: 'relative' }}>
                              <IconLineHeight
                                style={{
                                  transform: 'rotate(90deg)',
                                }}
                              />
                              <IconLineHeight
                                style={{
                                  position: 'absolute',
                                  transform: 'rotate(90deg) scaleY(-1)',
                                  left: 4,
                                  top: 4.5,
                                }}
                              />
                            </div>
                          }
                          disabled={processing}
                          styleKey={customStyleKey}
                          onClick={() => {
                            setTimeRange([
                              timestampOptions[0].value,
                              timestampOptions[timestampOptions.length - 1]
                                .value,
                            ]); // 选择视频的全长，理论上画面和音频的全长是一致的
                          }}
                        />
                      </div>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        marginBottom: 12,
                        alignItems: 'center',
                      }}
                    >
                      <div>名字：</div>
                      <Input
                        value={fileName}
                        disabled={processing}
                        onChange={(v) => setFileName(v)}
                        addAfter={
                          outPutFileType === '.m4a' && audioSuffixName
                            ? `.${audioSuffixName}`
                            : outPutFileType
                        }
                        style={{ flex: 1 }}
                      />
                      <LittleIconButton
                        tooltip="切换视频/音频切片"
                        disabled={
                          processing || !AudioHeadInfo?.chunksMsg?.length
                        }
                        styleKey={customStyleKey}
                        style={{
                          marginLeft: 6,
                          flexShrink: 0,
                          width: 32,
                          height: 32,
                        }}
                        icon={
                          isExportVideo ? (
                            <IconFileVideo style={{ strokeWidth: 5 }} />
                          ) : (
                            <IconMusic style={{ strokeWidth: 5 }} />
                          )
                        }
                        onClick={() => {
                          // 切换下载音频、视频，需要重置状态
                          setTimeRange([]);
                          setOutPutFileType(isExportVideo ? '.m4a' : '.mp4');
                          // “不要音频”只在视频模式有效，切到纯音频时必须回到真实音轨
                          if (selectedAudioIndex < 0) setSelectedAudioIndex(0);
                          setErrorRecord(undefined);
                          setErrMsg('');
                          setErrOriginMsg('');
                        }}
                      />
                    </div>
                    {isExportVideo ? (
                      <div
                        style={{
                          display: 'flex',
                          marginBottom: 12,
                          alignItems: 'center',
                        }}
                      >
                        <div style={{ width: 42, flexShrink: 0 }}>画质：</div>
                        <Select
                          size="small"
                          suffixIcon={
                            <Tooltip
                              content={
                                <div style={{ whiteSpace: 'pre-wrap' }}>
                                  {`特别高的画质要大会员(与b站限制有关)\n质量越大，视频体积越大\n视频清晰度与前面参数相关`}
                                </div>
                              }
                            >
                              <IconQuestionCircle />
                            </Tooltip>
                          }
                          disabled={processing}
                          value={selectedVideoIndex}
                          onChange={(v: number) => {
                            setTimeRange([]);
                            setSelectedVideoIndex(v);
                          }}
                          getPopupContainer={(node) => node.parentNode as any}
                        >
                          {(dash?.video || []).map((item, index) => {
                            const {
                              width,
                              height,
                              bandwidth,
                              frameRate,
                              codecs,
                            } = item;
                            return (
                              <Select.Option key={index} value={index}>
                                {`分辨率:${width}*${height}; 帧数:${Math.round(
                                  frameRate
                                )}; 质量:${bandwidth}; 编码:${
                                  codecs.split('.')?.[0]
                                }`}
                              </Select.Option>
                            );
                          })}
                        </Select>
                        <Popover
                          trigger="click"
                          disabled={processing}
                          getPopupContainer={(node) =>
                            node.parentElement as any
                          }
                          content={
                            <div
                              style={{
                                width: 320,
                                display: 'flex',
                                alignItems: 'center',
                              }}
                            >
                              <div style={{ whiteSpace: 'nowrap' }}>音频：</div>
                              {audioQualitySelect}
                            </div>
                          }
                        >
                          <LittleIconButton
                            styleKey={customStyleKey}
                            style={{
                              marginLeft: 6,
                              flexShrink: 0,
                              width: 32,
                              height: 32,
                            }}
                            disabled={processing}
                            icon={<IconFileAudio style={{ strokeWidth: 5 }} />}
                          />
                        </Popover>
                      </div>
                    ) : null}
                    {!isExportVideo ? (
                      <div
                        style={{
                          display: 'flex',
                          marginBottom: 12,
                          alignItems: 'center',
                        }}
                      >
                        <div style={{ width: 42, flexShrink: 0 }}>音频：</div>
                        {audioQualitySelect}
                      </div>
                    ) : null}
                    <div style={{ marginBottom: 12, ...spaceBetweenStyle }}>
                      <div>
                        大小：
                        {hasSubTitle && subTitleType === '3' ? (
                          '仅字幕，文件较小'
                        ) : (
                          <>
                            {sizePrediction.text}
                            {isDev ? reloadTrigger() : null}
                          </>
                        )}
                      </div>
                      <Space>
                        {hasSubTitle ? (
                          <SubTitleTypeSelect
                            disabled={processing}
                            value={subTitleType}
                            onChange={setSubTitleType}
                            className={`${customStyleKey}-text-button`}
                          />
                        ) : null}
                        <Trigger
                          trigger="click"
                          position="top"
                          popup={() => (
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 8,
                                padding: 12,
                                background: 'var(--color-bg-popup)',
                                boxShadow: '0 2px 8px 0 rgba(0, 0, 0, 0.15)',
                              }}
                            >
                              <div style={{ color: 'var(--color-text-1)' }}>
                                下载配置
                              </div>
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
                          )}
                        >
                          <IconThunderbolt
                            style={{ strokeWidth: 5, cursor: 'pointer' }}
                            className={`${customStyleKey}-text-button`}
                          />
                        </Trigger>
                        <Tooltip content="跳转设置页面">
                          <IconSettings
                            style={{ strokeWidth: 5, cursor: 'pointer' }}
                            className={`${customStyleKey}-text-button`}
                            onClick={() => {
                              chrome.runtime.sendMessage(
                                { type: 'open-setting-page' },
                                () => {}
                              );
                            }}
                          />
                        </Tooltip>
                        <Tooltip content="插件介绍文档(插件报错时，可查看)">
                          <IconBook
                            style={{ strokeWidth: 5, cursor: 'pointer' }}
                            className={`${customStyleKey}-text-button`}
                            onClick={() => {
                              chrome.runtime.sendMessage(
                                {
                                  type: 'open-setting-page',
                                  queryParams: { tab: 'instruction' },
                                },
                                () => {}
                              );
                            }}
                          />
                        </Tooltip>
                        <Tooltip content="切片历史记录">
                          <IconHistory
                            style={{ strokeWidth: 5, cursor: 'pointer' }}
                            className={`${customStyleKey}-text-button`}
                            onClick={() => cutHistoryRef.current?.setVisible()}
                          />
                        </Tooltip>
                        <Tooltip content="完整视频下载（桌面应用）">
                          <IconDesktop
                            style={{ strokeWidth: 5, cursor: 'pointer' }}
                            className={`${customStyleKey}-text-button`}
                            onClick={() =>
                              window.open(
                                DOWNLOAD_WHOLE_INSTRUCTION_URL,
                                '_blank',
                                'noopener,noreferrer'
                              )
                            }
                          />
                        </Tooltip>
                        <MyTips className={`${customStyleKey}-text-button`} />
                      </Space>
                    </div>
                    {sizePrediction.sizeMB > 1000 ? (
                      <div style={{ marginBottom: 12, ...spaceBetweenStyle }}>
                        <LargeDownloadWarning sizeMB={sizePrediction.sizeMB}>
                          鉴于浏览器限制，不建议切片超过1GB，可以尝试，有一定概率失败
                        </LargeDownloadWarning>
                        <span
                          className={`${customStyleKey}-text-button`}
                          style={{ marginLeft: 6, fontSize: '12px' }}
                          onClick={() =>
                            window.open(
                              DOWNLOAD_WHOLE_INSTRUCTION_URL,
                              '_blank',
                              'noopener,noreferrer'
                            )
                          }
                        >
                          使用桌面应用
                        </span>
                      </div>
                    ) : null}
                    {errMsg || !hasSharedArrayBuffer ? (
                      <div
                        style={{
                          marginBottom: 12,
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
                        {errMsg ? (
                          <Tooltip
                            content={
                              '导出最近 7 次失败记录与本次过程事件（含下载、编译阶段），反馈问题时可直接发给作者'
                            }
                          >
                            <span
                              className={`${customStyleKey}-text-button`}
                              style={{ marginLeft: 6, fontWeight: '600' }}
                              onClick={handleExportDiagnostics}
                            >
                              导出诊断信息
                            </span>
                          </Tooltip>
                        ) : null}
                      </div>
                    ) : !downloading && !encoding && !isExportVideo ? (
                      // 占位
                      <div></div>
                    ) : null}
                    {!initFfmpegSuccess ? (
                      <div
                        style={{
                          whiteSpace: 'pre-wrap',
                          marginBottom: 12,
                          fontSize: '12px',
                          color: 'red',
                        }}
                      >
                        初始化切片失败，请"检查浏览器使用的其他插件是否有冲突"或
                        <span
                          className={`${customStyleKey}-text-button`}
                          onClick={() =>
                            window.open(
                              DOWNLOAD_WHOLE_INSTRUCTION_URL,
                              '_blank',
                              'noopener,noreferrer'
                            )
                          }
                        >
                          完整视频下载说明（推荐）
                        </span>
                      </div>
                    ) : null}
                    <LastestVersionTip />
                    {!encoding &&
                    (downloading || (downloadProcess && errorRecord)) ? (
                      <div style={{ marginBottom: 12 }}>
                        {downloading ? (
                          <div style={spaceBetweenStyle}>
                            <div>下载进度：【速度：{networkSpeed} MB/s】</div>
                            <div>剩余时间：{downloadNeed}</div>
                          </div>
                        ) : null}

                        <Progress
                          percent={downloadProcess}
                          color={theme?.primaryColor}
                        />
                      </div>
                    ) : null}
                    {encoding ? (
                      <div style={{ marginBottom: 12 }}>
                        编译进度：
                        <Progress
                          percent={calculEncodeProcess}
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
                            cutHistoryRef.current?.setVisible(false);
                          }}
                        >
                          取消
                        </Button>
                        <Button
                          size="small"
                          type={isThemeWhite ? undefined : 'primary'}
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
                                if (hasSubTitle && subTitleType === '3') {
                                  downFileToLocal(
                                    validateFileName + '.srt',
                                    toSrtFile(b / 1000, e / 1000)
                                  );
                                  return;
                                }
                                setVisible(false);
                                cutHistoryRef.current?.setVisible(false);
                                await downloadPart(b / 1000, e / 1000);
                              });
                            }
                          }}
                        >
                          确定
                        </Button>
                        {!encoding && errorRecord ? (
                          <Button
                            size="small"
                            type={isThemeWhite ? undefined : 'primary'}
                            className={`${customStyleKey}-button`}
                            style={{ borderRadius: 12 }}
                            onClick={() => {
                              if (processing) {
                                errorRecord.questQueue.forEach((item: any) =>
                                  item?.abort?.()
                                ); // 停止所有请求
                              } else {
                                void runDownload(async () => {
                                  setVisible(false);
                                  cutHistoryRef.current?.setVisible(false);
                                  await handleRequestQueue();
                                });
                              }
                            }}
                          >
                            {processing ? '暂停' : '断点重连'}
                          </Button>
                        ) : null}
                      </Space>
                    </div>
                  </div>
                </>
              )}
            </div>
          }
          onCancel={() => {
            setVisible(false);
            cutHistoryRef.current?.setVisible(false);
          }}
        >
          {processing ? (
            <Progress
              style={{ position: 'absolute', left: -16, top: -16 }}
              showText={false}
              size="large"
              type="circle"
              percent={encoding ? calculEncodeProcess : downloadProcess}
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
        <CutHistory
          ref={cutHistoryRef}
          wrapperStyle={{
            border: `1.5px solid ${theme.primaryColor}`,
          }}
        />
        <MyConfetti ref={certButtonRef} />
      </div>
    </Draggable>
  );
};

export default DownloadVideo;

const TimestampSelect = (props: any) => {
  const { value, onChange, options, placeholder, disabled } = props;

  return (
    <Select
      placeholder={placeholder}
      showSearch
      value={value}
      disabled={disabled}
      style={{ width: 120 }}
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
      style={{ width: 120 }}
      placeholder={placeholder}
      value={typeof value === 'number' ? formatTime(value, true) : value}
      onChange={handleChange}
      getPopupContainer={(node) => node.parentElement as any}
    />
  );
};

const LittleIconButton = (props: {
  styleKey?: string;
  onClick?: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  tooltip?: ReactNode;
  style?: CSSProperties;
}) => {
  const { onClick, icon, disabled, tooltip, style } = props;
  const styleKey = props.styleKey || 'as_cut';

  const node = (
    <Button
      icon={icon}
      style={{ marginLeft: 4, width: 24, height: 24, ...style }}
      type="text"
      className={`${styleKey}-text-button`}
      disabled={disabled}
      onClick={() => {
        onClick?.();
      }}
    />
  );

  return tooltip ? <Tooltip content={tooltip}>{node}</Tooltip> : node;
};
