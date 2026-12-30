// Live2D 形象的动态 content script 管理。
//
// 架构说明：
// - 核心 contentScript.bundle.js（下载主功能）在 manifest.json 中静态声明，
//   由浏览器保证注入，不参与动态注册；
// - Live2D 是非核心周边功能，通过 chrome.scripting 动态注册/注销，
//   开关开启时注入下列 js/css，关闭时整体注销（绝不能注册成空 js/css）。

const live2dJsList = [
  'public/live2d/lib/TweenLite.js',
  'public/live2d/lib/live2d_display/pixi.min.js',
  'public/live2d/lib/live2d_display/unsafe-eval.min.js',
  'public/live2d/lib/live2d_display/live2dcubismcore.min.js',
  'public/live2d/lib/live2d_display/live2d.min.js',
  'public/live2d/lib/live2d_display/index.min.js',
  'public/live2d/lib/pio/pio_sdk4.js',
  'public/live2d/lib/pio/pio.js',
  'public/live2d/lib/load.js',
];

const live2dCssList = ['public/live2d/lib/pio/pio.css'];

const BILIBILI_MATCHES = [
  'http://www.bilibili.com/video/*',
  'https://www.bilibili.com/video/*',
  'http://www.bilibili.com/festival/*',
  'https://www.bilibili.com/festival/*',
  // 'http://www.bilibili.com/bangumi/play/*', // 以后需要的时候再考虑加
  // 'https://www.bilibili.com/bangumi/play/*',
];

// 当前版本仍在使用的动态 content script ID 白名单。
// 核心 bundle 已迁移到 manifest 静态声明，故白名单中只有 live2d。
// 以后新增/改动态 ID 时维护这里即可，历史遗留 ID 会被自愈逻辑自动注销。
const LIVE2D_SCRIPT_ID = 'live2d';
const ACTIVE_SCRIPT_IDS = [LIVE2D_SCRIPT_ID];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// register/unregister 在浏览器重启后的脚本恢复窗口期可能报的冲突错误
const isConflictError = (e: any) =>
  /Duplicate script ID|does not exist|not fully registered|The script does not exist/i.test(
    e?.message ? String(e.message) : String(e)
  );

const withConflictRetry = async (
  fn: () => Promise<void>,
  attempt = 0
): Promise<void> => {
  try {
    await fn();
  } catch (e) {
    // 仅在「重复注册 / 脚本不存在或未注册完成」时等待后重试，
    // 其它错误（如脚本文件不存在）继续抛出
    if (!isConflictError(e) || attempt >= 2) {
      throw e;
    }
    await sleep(200);
    return withConflictRetry(fn, attempt + 1);
  }
};

const getLive2dContentConfig =
  (): chrome.scripting.RegisteredContentScript => ({
    id: LIVE2D_SCRIPT_ID,
    matches: BILIBILI_MATCHES,
    js: live2dJsList,
    css: live2dCssList,
    runAt: 'document_idle',
  });

const isLive2dRegistered = async (): Promise<boolean> => {
  const registered = await chrome.scripting.getRegisteredContentScripts({
    ids: [LIVE2D_SCRIPT_ID],
  });
  return registered.length > 0;
};

/**
 * 按开关状态对齐 Live2D 动态注册：
 * 开启 → 未注册则注册、已注册则更新（持久化注册保存的是旧版本的
 * 文件列表快照，update 可让配置随新版本自愈）；关闭 → 注销。
 */
export const setLive2dEnabled = (enabled: boolean): Promise<void> =>
  withConflictRetry(async () => {
    const registered = await isLive2dRegistered();
    if (enabled) {
      const script = getLive2dContentConfig();
      if (registered) {
        await chrome.scripting.updateContentScripts([script]);
      } else {
        await chrome.scripting.registerContentScripts([script]);
      }
    } else if (registered) {
      await chrome.scripting.unregisterContentScripts({
        ids: [LIVE2D_SCRIPT_ID],
      });
    }
  });

/**
 * 自愈清理：注销所有不在白名单内的动态 content script。
 *
 * registerContentScripts 默认持久化（persistAcrossSessions: true），
 * 浏览器重启 / 扩展版本更新后注册仍然保留。旧版本（如 id 为 'content'
 * 的整体注册、本地调试残留的 id）若不清理，会与新的注册并存，
 * 导致脚本被重复注入。service worker 每次启动时执行一次即可。
 * 注意：getRegisteredContentScripts 只返回动态注册，不包含 manifest
 * 里的静态声明，清理不会影响核心 bundle。
 */
export const cleanupUnknownContentScripts = (): Promise<void> =>
  withConflictRetry(async () => {
    const registered = await chrome.scripting.getRegisteredContentScripts();
    const staleIds = registered
      .map((script) => script.id)
      .filter((id) => !ACTIVE_SCRIPT_IDS.includes(id));
    if (staleIds.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: staleIds });
      console.info('[asoul] 已清理历史动态 content script 注册:', staleIds);
    }
  });
