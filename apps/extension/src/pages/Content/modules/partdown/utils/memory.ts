// 内存监控工具：仅用于开发期排查内存（如 ffmpeg/wasm/下载缓冲）占用。
// performance.memory 是 Chromium 私有 API，只反映 JS 堆；wasm 线性内存与 worker 不计入，
// 需要更准的数据时用 measurePreciseMemory()（performance.measureUserAgentSpecificMemory）。

interface LegacyMemoryInfo {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

export interface MemorySnapshot {
  used: number; // 已用 JS 堆（字节）
  total: number; // 已分配 JS 堆（字节）
  limit: number; // JS 堆上限（字节）
}

// 把字节格式化为人类可读字符串
export const formatBytes = (bytes?: number): string => {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
};

// 当前是否支持读取 JS 堆信息（Chromium 系才有）
export const isMemorySupported = (): boolean =>
  typeof performance !== 'undefined' && Boolean((performance as any).memory);

// 同步读取一次 JS 堆快照，不支持时返回 null
export const getMemorySnapshot = (): MemorySnapshot | null => {
  if (!isMemorySupported()) return null;
  const mem = (performance as any).memory as LegacyMemoryInfo;
  return {
    used: mem.usedJSHeapSize,
    total: mem.totalJSHeapSize,
    limit: mem.jsHeapSizeLimit,
  };
};

// 在控制台打一条带标签的内存日志，方便在关键步骤前后埋点对比
export const logMemory = (label = ''): MemorySnapshot | null => {
  const snap = getMemorySnapshot();
  if (!snap) {
    console.log(
      `[mem]${label ? ' ' + label : ''} 当前环境不支持 performance.memory`
    );
    return null;
  }
  console.log(
    `[mem]${label ? ' ' + label : ''} used=${formatBytes(
      snap.used
    )} total=${formatBytes(snap.total)} limit=${formatBytes(snap.limit)}`
  );
  return snap;
};

// 精确测量（含 wasm 线性内存 / worker 等），需要跨源隔离（crossOriginIsolated）。
// 返回 { bytes } 成功；否则返回 { error } 说明原因，便于 UI 给出明确反馈。
export const measurePreciseMemory = async (): Promise<
  { bytes: number; error?: undefined } | { bytes?: undefined; error: string }
> => {
  if (typeof crossOriginIsolated !== 'undefined' && !crossOriginIsolated) {
    return { error: '需开启跨源隔离(设置项 enableCOIsolation)后刷新页面' };
  }
  const measure = (performance as any).measureUserAgentSpecificMemory;
  if (typeof measure !== 'function') {
    return { error: '当前环境不支持 measureUserAgentSpecificMemory' };
  }
  try {
    const result = await measure.call(performance);
    return { bytes: result?.bytes ?? 0 };
  } catch (e: any) {
    return { error: e?.message || '测量失败' };
  }
};

// 阶段打点：精确测量当前内存，并打印「相对起点」与「相对上次」的差值。
// 用于在 ffmpeg 各 pass 的缝隙处埋点，观察输入涌入、峰值水位、回收是否干净。
// 注意：精确测量是异步的，测的是阶段稳定水位，不是瞬时尖峰；exec 同步阻塞期间无法测。
let __markBase: number | null = null;
let __markLast: number | null = null;

// 重置基准（建议在一次 encode 开始前调用）
export const resetMemoryMark = () => {
  __markBase = null;
  __markLast = null;
};

export const markPrecise = async (label = ''): Promise<void> => {
  const heap = getMemorySnapshot(); // JS 堆：精度高，补精确测量在 GB 量级的盲区
  const res = await measurePreciseMemory();
  const heapStr = heap ? ` | JS堆=${formatBytes(heap.used)}` : '';
  if (res.error) {
    console.log(`[mem-mark] ${label}: ${res.error}${heapStr}`);
    return;
  }
  const cur = res.bytes as number;
  if (__markBase === null) __markBase = cur;
  const sinceBase = cur - __markBase;
  const sinceLast = __markLast === null ? 0 : cur - __markLast;
  __markLast = cur;
  const sign = (n: number) => (n >= 0 ? '+' : '-');
  console.log(
    `[mem-mark] ${label}: 全量=${formatBytes(cur)} | 距起点=${sign(
      sinceBase
    )}${formatBytes(Math.abs(sinceBase))} | 距上次=${sign(
      sinceLast
    )}${formatBytes(Math.abs(sinceLast))}${heapStr}`
  );
};
