import { FFmpeg, ProgressEventCallback } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

interface IInitFFmpegParams {
  enableSingleVersion?: boolean;
  log?: boolean;
  onProgress?: ProgressEventCallback;
}

export const initFFmpeg = async (params: IInitFFmpegParams) => {
  const { enableSingleVersion, log, onProgress } = params;
  const ffmpeg = new FFmpeg();
  log &&
    ffmpeg.on('log', ({ message }) => {
      console.log('ffmpeg log: ', message);
    });
  onProgress && ffmpeg.on('progress', onProgress);
  await ffmpeg.load(
    enableSingleVersion
      ? {
        coreURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/single/ffmpeg-core.js'),
          'text/javascript'
        ),
        wasmURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/single/ffmpeg-core.wasm'),
          'application/wasm'
        ),
        classWorkerURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/worker.js'),
          'text/javascript'
        ),
      }
      : {
        coreURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/multi/ffmpeg-core.js'),
          'text/javascript'
        ),
        wasmURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/multi/ffmpeg-core.wasm'),
          'application/wasm'
        ),
        workerURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/multi/ffmpeg-core.worker.js'),
          'text/javascript'
        ),
        classWorkerURL: await toBlobURL(
          chrome.runtime.getURL('./public/vendor/worker.js'), // 需要手动处理，copy @ffmpeg/ffmpeg/dist/esm/work.js到这个位置，还要把import的内容处理一下
          'text/javascript'
        ),
      }
  );
  return ffmpeg;
};
