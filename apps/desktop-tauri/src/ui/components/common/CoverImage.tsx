import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { fetchRemoteImage } from '../../../platform/images';

type CacheEntry = {
  promise: Promise<string>;
  objectUrl?: string;
  references: number;
  cleanup?: ReturnType<typeof setTimeout>;
};

const cache = new Map<string, CacheEntry>();

function acquire(url: string): CacheEntry {
  let entry = cache.get(url);
  if (!entry) {
    entry = {
      references: 0,
      promise: fetchRemoteImage(url).then(({ bytes, mimeType }) => {
        const objectUrl = URL.createObjectURL(
          new Blob([new Uint8Array(bytes)], { type: mimeType })
        );
        const current = cache.get(url);
        if (current) current.objectUrl = objectUrl;
        return objectUrl;
      }),
    };
    entry.promise.catch(() => {
      if (cache.get(url) === entry) cache.delete(url);
    });
    cache.set(url, entry);
  }
  entry.references += 1;
  if (entry.cleanup) clearTimeout(entry.cleanup);
  return entry;
}

function release(url: string, entry: CacheEntry): void {
  entry.references = Math.max(0, entry.references - 1);
  if (entry.references !== 0) return;
  // 切换任务页时短期保留，避免同一封面重复跨 IPC；长期闲置则释放 Blob 内存。
  entry.cleanup = setTimeout(() => {
    if (entry.references !== 0 || cache.get(url) !== entry) return;
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    cache.delete(url);
  }, 60_000);
}

export function CoverImage({
  source,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { source: string }) {
  const [localSource, setLocalSource] = useState<string>();

  useEffect(() => {
    if (!source) {
      setLocalSource(undefined);
      return;
    }
    let active = true;
    const entry = acquire(source);
    entry.promise.then(
      (url) => {
        if (active) setLocalSource(url);
      },
      () => {
        if (active) setLocalSource(undefined);
      }
    );
    return () => {
      active = false;
      release(source, entry);
    };
  }, [source]);

  return <img {...props} src={localSource} />;
}
