import dayjs from 'dayjs';
import { AppVersion, browserApp } from '.';

// 诊断信息采集：只服务"用户反馈失败时能直接导出证据"。
// 约束：只在失败路径记录、不常驻上报、不保存签名 URL（query 全部丢弃）、不存 cookie 与账号信息。

export interface DiagnosticEvent {
  t: string; // 本地时间
  scope: string; // 事件来源：sidx / fetch / download / encode
  msg: string;
}

export interface FailureSnapshot {
  key: string; // 去重键：同视频同场景同原因只保留最新一条
  time: string;
  scene: 'metadata' | 'parse' | 'download' | 'encode';
  videoId?: string;
  pNum?: number;
  pageUrl?: string;
  error: string;
  detail?: Record<string, any>;
  events: DiagnosticEvent[];
}

const EVENT_LIMIT = 50;
const EVENT_KEEP = 15; // 每条快照带上的最近事件数
const MSG_LIMIT = 240;
const SNAPSHOT_LIMIT = 7;
const STORAGE_KEY = 'as-cut-diagnostics';

const events: DiagnosticEvent[] = [];

// 只保留协议、域名与路径，签名参数一律丢弃
export const sanitizeUrl = (url?: string) => {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch (e) {
    return `${url}`.split('?')[0].split('#')[0];
  }
};

export const recordDiagnostic = (scope: string, msg: any) => {
  const text = `${msg ?? ''}`.slice(0, MSG_LIMIT);
  events.push({ t: dayjs().format('HH:mm:ss.SSS'), scope, msg: text });
  if (events.length > EVENT_LIMIT) events.splice(0, events.length - EVENT_LIMIT);
};

export const getRecentEvents = (limit = EVENT_KEEP) => events.slice(-limit);

const readSnapshotList = () =>
  new Promise<FailureSnapshot[]>((resolve) => {
    try {
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        const list = result?.[STORAGE_KEY];
        resolve(Array.isArray(list) ? list : []);
      });
    } catch (e) {
      resolve([]);
    }
  });

// 失败时覆盖写入：同一视频的重复失败只更新时间与事件，不占满 7 个名额
export const saveFailureSnapshot = (snapshot: {
  scene: FailureSnapshot['scene'];
  videoId?: string;
  pNum?: number;
  pageUrl?: string;
  error: any;
  detail?: Record<string, any>;
}) => {
  const error = `${snapshot.error ?? ''}`.slice(0, MSG_LIMIT * 2);
  const key = `${snapshot.scene}|${snapshot.videoId || ''}|${snapshot.pNum ?? ''}|${error}`;
  const record: FailureSnapshot = {
    key,
    time: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    scene: snapshot.scene,
    videoId: snapshot.videoId,
    pNum: snapshot.pNum,
    pageUrl: sanitizeUrl(snapshot.pageUrl),
    error,
    detail: snapshot.detail,
    events: getRecentEvents(),
  };
  readSnapshotList().then((list) => {
    const next = [record, ...list.filter((item) => item?.key !== key)].slice(
      0,
      SNAPSHOT_LIMIT
    );
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: next });
    } catch (e) {}
  });
};

const readSyncSettings = () =>
  new Promise<Record<string, any>>((resolve) => {
    try {
      chrome.storage.sync.get(
        ['enableSingleVersion', 'enableCOIsolation', 'enableLive2d'],
        (result) => resolve(result || {})
      );
    } catch (e) {
      resolve({});
    }
  });

const formatDetail = (detail?: Record<string, any>) => {
  if (!detail) return [];
  return Object.entries(detail).map(([key, value]) => {
    const text =
      typeof value === 'object' ? JSON.stringify(value) : `${value ?? ''}`;
    return `  ${key}: ${text}`;
  });
};

// 组装为单份纯文本，用户可直接保存后又贴过来
export const buildDiagnosticsText = async () => {
  const settings = await readSyncSettings();
  const snapshots = await readSnapshotList();
  const lines: string[] = [];

  lines.push('A-SOUL 切片下载插件 · 诊断信息');
  lines.push(
    `导出时间: ${dayjs().format('YYYY-MM-DD HH:mm:ss')} 时区: ${
      Intl.DateTimeFormat().resolvedOptions().timeZone
    }`
  );
  lines.push(`插件版本: ${chrome.runtime.getManifest().version} (AppVersion ${AppVersion})`);
  lines.push(`浏览器: ${browserApp} / ${navigator.userAgent}`);
  lines.push(
    `设置: 单线程=${settings.enableSingleVersion !== false} 强制COI=${Boolean(
      settings.enableCOIsolation
    )} Live2D=${Boolean(settings.enableLive2d)}`
  );
  lines.push('');

  if (!snapshots.length) {
    lines.push('【最近失败记录】无');
  } else {
    lines.push(`【最近失败记录】共 ${snapshots.length} 条（新的在前）`);
    snapshots.forEach((item, index) => {
      lines.push('');
      lines.push(
        `--- ${index + 1}. [${item.scene}] ${item.time} ${item.videoId || ''} P${
          item.pNum ?? ''
        } ---`
      );
      if (item.pageUrl) lines.push(`  页面: ${item.pageUrl}`);
      lines.push(`  错误: ${item.error}`);
      lines.push(...formatDetail(item.detail));
      if (item.events?.length) {
        lines.push('  过程事件:');
        item.events.forEach((event) => {
          lines.push(`    ${event.t} [${event.scope}] ${event.msg}`);
        });
      }
    });
  }

  lines.push('');
  lines.push('【本次页面事件】');
  if (!events.length) {
    lines.push('无');
  } else {
    events.forEach((event) => {
      lines.push(`${event.t} [${event.scope}] ${event.msg}`);
    });
  }

  return lines.join('\n');
};

export const getDiagnosticsFileName = () =>
  `asoul-cut-diagnostics-${dayjs().format('YYYYMMDD-HHmmss')}.txt`;

// 扩展页（options/popup）内直接触发保存；content script 走 downFileToLocal
export const downloadTextFile = (fileName: string, text: string) => {
  const url = URL.createObjectURL(
    new Blob([`\ufeff${text}`], { type: 'text/plain;charset=utf-8' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
