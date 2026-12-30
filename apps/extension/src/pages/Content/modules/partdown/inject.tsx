/* eslint-disable no-restricted-globals */
import React, { useEffect, useMemo, useState } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { IconExclamationCircle } from '@arco-design/web-react/icon';
import { render } from 'react-dom';
import { isArray } from 'lodash';

import { pickTheme } from './config';
import DownloadVideo from './DownloadVideo';
import DownloadVideoFlv from './DownloadVideoFlv';
import { useVideoSubTitle } from './hooks';
import {
  downFileToLocal,
  downloadIframeId,
  getRandom,
  getUrlAllParams,
} from './utils/common';
import {
  buildDiagnosticsText,
  getDiagnosticsFileName,
  recordDiagnostic,
  saveFailureSnapshot,
} from '../../../../utils/diagnostics';

import { defaultThemeConfig } from '../../../../components/ConfigForm/ThemeForm';
import { normalizeThemeConfig } from '../../../../components/CustomTheme/utils';
import { calculate2Color } from '../../../../utils/customStyle';

import './index.css';

// 获取本地图库
const getUserImgs = async () => {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['userImgs'], function (result) {
      resolve(result.userImgs || []);
    });
  });
};

interface IProps {
  enableSingleVersion?: boolean;
}

const InjectApp = (props: IProps) => {
  const { enableSingleVersion } = props;
  const [theme, setTheme] = useState<any>({});
  const [formatTheme, setFormatTheme] = useState({});
  const [getingVideoInfo, setGetingVideoInfo] = useState(true);
  const [infoError, setInfoError] = useState(''); // 获取视频信息失败的原因
  const [pageList, setPageList] = useState<any[]>([]);
  const [pNum, setPNum] = useState(0);
  const [vid, setVid] = useState(''); // aid 或 bvid
  const [cid, setCid] = useState<number>();
  const [stream, setStream] = useState<any>({});
  const [pageUrl, setPageUrl] = useState(location.href);
  const videoTitle = (
    (document.getElementsByClassName('video-title')?.[0] ||
      document.getElementsByClassName('video-toobar_title')?.[0]) as any
  )?.innerText;

  // 处理主题配置
  const handleJudgeTheme = () => {
    chrome.storage.sync.get(['themeConfig'], async function (result) {
      const { themeConfig = defaultThemeConfig } = result || {};
      const { imgKeys } = themeConfig;
      // 获取随机原始数据
      const themeImgKey = getRandom(imgKeys);
      const temp: any = await pickTheme(themeImgKey);
      // 处理成渲染需要的格式
      const userImgs: any[] = (await getUserImgs()) || ([] as any);
      const handleImg = (src?: string) => {
        if (!src) return undefined;
        if (/^https?:/.test(src)) {
          return src;
        } else if (src.startsWith('chrome-extension://')) {
          return chrome.runtime.getURL(
            src.split('//')[1].split('/').slice(1).join('/')
          );
        } else {
          return userImgs.find((i: any) => i.name === src)?.src || src;
        }
      };

      const config = normalizeThemeConfig(temp)?.theme || {}; // 标准化主题配置
      const obj = {
        key: 'as_cut', // 这里因为只会存在一个，所以没问题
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
      setTheme(temp);
      setFormatTheme(obj);
    });
  };

  // 获取当前视频页面信息
  const getPageList = async (videoId: string) => {
    const params = videoId.startsWith('av') // 判断是aid 还是 bvid
      ? `aid=${videoId.slice(2)}`
      : `bvid=${videoId}`;
    const api_url = `https://api.bilibili.com/x/player/pagelist?${params}`;
    const re = await fetch(api_url, { credentials: 'include' });
    const apiJson = await re.json();
    setPageList(apiJson.data);
    return apiJson.data;
  };

  // 获取视频流
  const getVideoStream = async (videoId: string, cid: string) => {
    const apiPath = '/x/player/playurl';
    const qn = '126';
    const params = videoId.startsWith('av') // 判断是aid 还是 bvid
      ? `avid=${videoId.slice(2)}`
      : `bvid=${videoId}`;
    const api_url = `https://api.bilibili.com${apiPath}?${params}&cid=${cid}&fnver=0&fnval=4048&fourk=1&qn=${qn}`;
    const re = await fetch(api_url, { credentials: 'include' });
    const apiJson = await re.json();
    return apiJson.data || apiJson.result;
  };

  // 获取字幕信息(不一定有)
  const { subTitles } = useVideoSubTitle({ vid, cid });

  const handle = useMemo(() => {
    let timer: any;
    const fn = async () => {
      // if (
      //   window.location.href.startsWith('https://www.bilibili.com/bangumi/play')
      // ) {
      //   const bangumiInfo = await getBangumiPlayInfo();
      //   setVid(bangumiInfo.arc.bvid);
      //   setCid(bangumiInfo.arc.cid);
      //   setStream(bangumiInfo.video_info);
      //   setGetingVideoInfo(false);
      //   return;
      // }
      const targetPrefix = [
        'https://www.bilibili.com/video/',
        'https://www.bilibili.com/festival/',
      ];
      const matchPrefix = targetPrefix.find((str) =>
        window.location.href.startsWith(str)
      );
      if (!matchPrefix) return;
      const matchKey = matchPrefix.split('/').at(-2);
      let aid_or_bvid = '';
      if (matchKey === 'video')
        aid_or_bvid = window.location.pathname.split('/')[2];
      else if (matchKey === 'festival') aid_or_bvid = getUrlAllParams()?.bvid;
      if (!aid_or_bvid) return;

      setGetingVideoInfo(true);
      setInfoError('');
      setVid(aid_or_bvid);
      const p = Number(getUrlAllParams()?.p || 0);
      setPNum(p);
      try {
        const list = await getPageList(aid_or_bvid);
        const { cid } = list?.[p > 0 ? p - 1 : p] || {};
        cid && setCid(cid);
        const streamInfo = await getVideoStream(aid_or_bvid, cid);
        if (streamInfo) {
          const { durl, dash } = streamInfo;
          // http 地址在 https 页面会按混合内容被直接拦截，这里必须真正写回；
          // 只替换开头的 scheme，避免误改查询参数里的内容
          durl?.forEach((item: any) => {
            if (item?.url)
              item.url = item.url.replace(/^http:\/\//i, 'https://');
          });
          if (dash) {
            const { dolby, flac } = dash;
            if (isArray(dolby?.audio))
              dash.audio?.unshift(
                ...dolby.audio.map((i) => ({
                  ...i,
                  as_cut_audio_key: 'dolby',
                }))
              );
            if (flac?.audio)
              dash.audio?.unshift({ ...flac.audio, as_cut_audio_key: 'hifi' });
          }
        }
        setStream(streamInfo);
      } catch (e: any) {
        // 这一层失败以前只打 console，页面只剩转圈；现在留痕并给出重试入口
        const msg = typeof e === 'string' ? e : e?.message || `${e}`;
        recordDiagnostic('metadata', msg);
        saveFailureSnapshot({
          scene: 'metadata',
          videoId: aid_or_bvid,
          pNum: p,
          pageUrl: window.location.href,
          error: msg,
        });
        setInfoError(msg);
      } finally {
        setGetingVideoInfo(false);
      }
    };
    return () => {
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => fn(), 1520);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (pageUrl !== location.href) setPageUrl(location.href);
    }, 1000);

    setStream({});
    handleJudgeTheme();
    handle();

    return () => clearInterval(timer);
  }, [pageUrl]);

  // 导出获取信息阶段的失败记录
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

  return (
    <div>
      {getingVideoInfo ? (
        <Tooltip content={'获取视频信息ing'}>
          <Button
            shape="circle"
            className="trigger-button"
            style={{ width: 50, height: 50 }}
            icon={
              <img
                crossOrigin="anonymous"
                style={{
                  width: '100%',
                  height: '100%',
                  animation: 'loading 1.6s linear infinite',
                }}
                src={chrome.runtime.getURL('./public/assets/ava_loading.gif')}
                alt="获取视频信息ing"
              />
            }
          />
        </Tooltip>
      ) : infoError ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            justifyContent: 'center',
          }}
        >
          <Tooltip content={`获取视频信息失败：${infoError}（点击重试）`}>
            <Button
              shape="circle"
              className="trigger-button"
              style={{ width: 50, height: 50 }}
              onClick={() => handle()}
              icon={<IconExclamationCircle style={{ fontSize: 24 }} />}
            />
          </Tooltip>
          <Tooltip content="导出诊断信息，反馈问题时可直接发给作者">
            <Button size="mini" onClick={handleExportDiagnostics}>
              导出诊断
            </Button>
          </Tooltip>
        </div>
      ) : null}
      {theme?.key && stream?.dash ? (
        <DownloadVideo
          vid={vid}
          pNum={pNum}
          subTitles={subTitles}
          videoTitle={videoTitle}
          dash={stream?.dash}
          duration={stream.timelength}
          theme={formatTheme || {}}
          enableSingleVersion={enableSingleVersion}
        />
      ) : /flv/.test(stream?.format || '') && stream?.durl?.[0]?.url ? (
        <DownloadVideoFlv
          vid={vid}
          videoTitle={videoTitle}
          streamUrl={stream.durl[0].url}
          duration={stream.timelength}
          theme={formatTheme || {}}
          enableSingleVersion={enableSingleVersion}
        />
      ) : null}
      <iframe id={downloadIframeId} style={{ display: 'none' }}></iframe>
      {/* {isDev ? <MemoryMonitor /> : null} */}
    </div>
  );
};

const inject = () => {
  chrome.storage.sync.get(
    ['enableDownload', 'enableSingleVersion'],
    function (result) {
      if (result.enableDownload !== false) {
        const injectDOM = document.createElement('div');
        injectDOM.id = 'handle-video-download';
        document.body.appendChild(injectDOM);
        render(
          <InjectApp
            enableSingleVersion={result.enableSingleVersion !== false}
          />,
          injectDOM
        );
      }
    }
  );
};

inject();
