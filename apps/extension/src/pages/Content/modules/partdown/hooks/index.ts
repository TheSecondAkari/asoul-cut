import { useEffect, useRef, useState } from 'react';
import { subtitlesToSRT } from '../utils/biliSubTitleToSrt';
import { downFileToLocal } from '../utils/common';

// 获取视频信息aid
const getVideoAid = async (bvid: string) => {
  const apiPath = '/x/web-interface/view'; // 获取 aid + cid
  const params = `bvid=${bvid}`;
  const api_url = `https://api.bilibili.com${apiPath}?${params}`;
  const re: any = await fetch(api_url, { credentials: 'include' });
  const apiJson = await re.json();
  return apiJson?.data?.aid;
};

// 获取字幕信息(不一定有)
const getVideoSubTitle = async (aid: string | number, cid: number) => {
  const apiPath = '/x/player/wbi/v2'; // 获取 aid + cid
  const params = `aid=${aid.toString().replace('av', '')}&cid=${cid}`;
  const api_url = `https://api.bilibili.com${apiPath}?${params}`;
  const re: any = await fetch(api_url, { credentials: 'include' });
  const apiJson = await re.json();
  return apiJson?.data;
};

export interface SubTitleBase {
  key: string | number;
  label: string;
  url: string;
}

// 获取字幕信息(不一定有)
export const useVideoSubTitle = (params: { vid: string; cid?: number }) => {
  const { vid, cid } = params || {};
  const [subTitles, setSubTitles] = useState<SubTitleBase[]>([]);
  const [loading, setLoading] = useState(false);

  const times = useRef(0);

  const fetchSubTitle = async (vid, cid) => {
    times.current++;
    const index = times.current;
    if (!vid || !cid) {
      setSubTitles([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      let aid;
      if (vid.startsWith('av')) aid = vid;
      else aid = await getVideoAid(vid);
      const data = await getVideoSubTitle(aid, cid);
      if (index === times.current) {
        setLoading(false);
        setSubTitles(
          (data?.subtitle?.subtitles || [])
            .filter((i) => i.subtitle_url)
            .map((item) => ({
              key: item.id_str || item.id,
              label: item.lan_doc,
              url: item.subtitle_url,
            }))
        );
      }
    } catch (error) {
      if (index === times.current) {
        setLoading(false);
        setSubTitles([]);
      }
    }
  };

  useEffect(() => {
    fetchSubTitle(vid, cid);
  }, [vid, cid]);

  return { subTitles, loading };
};

export interface SubTitleContentItem {
  from: number;
  to: number;
  sid: number;
  location: number;
  content: string;
  music: number;
}

export const useParseSubTitle = (params?: SubTitleBase) => {
  const { key, label, url } = params || {};

  const [data, setData] = useState<any>();
  const [loading, setLoading] = useState(false);

  const times = useRef(0);

  const fetchContent = async (url?: string) => {
    times.current++;
    const index = times.current;
    if (!url) {
      setData(undefined);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const res = await fetch(url);
      const resData = await res.json();
      if (index === times.current) {
        setData(resData);
        setLoading(false);
      }
    } catch (error) {
      if (index === times.current) {
        setLoading(false);
        setData(undefined);
      }
    }
  };

  useEffect(() => {
    fetchContent(url);
  }, [url]);

  const subTitleContent: SubTitleContentItem[] = data?.body;

  // 这是用 时间是 秒
  const toSrtFile = (startTime, endTime) => {
    try {
      const list = subTitleContent;
      if (list?.length) {
        let startIndex = list.findIndex((i) => i.from > startTime);
        startIndex > 0 && startIndex--;
        let endIndex = list.findIndex((i) => i.to >= endTime);
        endIndex < 0 && (endIndex = list.length + 1);
        if (startIndex > -1 && endIndex > startIndex) {
          const newList = JSON.parse(
            JSON.stringify(list.slice(startIndex, endIndex))
          );
          newList.forEach((item) => {
            item.from -= startTime;
            item.from < 0 && (item.from = 0);
            item.to -= startTime;
          });
          const pieces = newList.filter((i) => i.to > 0 && i.from < endTime);
          const content = subtitlesToSRT(pieces);
          const file = new Blob([content]);
          return file;
        }
      }
    } catch (error) {
      console.log('toSrtFile Error', error);
    }
  };

  const downloadWholeSrtFile = (fileName: string) => {
    try {
      const list = subTitleContent;
      if (list?.length) {
        const pieces = JSON.parse(JSON.stringify(list));
        const content = subtitlesToSRT(pieces);
        const file = new Blob([content]);
        downFileToLocal(fileName + '.srt', file);
        return file;
      }
    } catch (error) {
      console.log('toSrtFile Error', error);
    }
  };

  return { data, subTitleContent, toSrtFile, loading, downloadWholeSrtFile };
};
