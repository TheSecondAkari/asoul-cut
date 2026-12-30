const {
  watchStart,
  watchStop,
  biliDownloadProxyStart,
  biliDownloadProxyStop,
} = require('./bilibiliRequestV3');
const {
  cleanupUnknownContentScripts,
  setLive2dEnabled,
} = require('./contentConfig');

// 视频跳转到对应时间点
// const videoJump = (time) => {
//   chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
//     tabs[0]?.id &&
//       chrome.scripting.executeScript({
//         target: { tabId: tabs[0].id },
//         func: (currentTime) => {
//           const ele =
//             document.getElementsByClassName('bpx-player-video-wrap')[0]
//               ?.children?.[0] ||
//             document.getElementsByTagName('bwp-video')[0] ||
//             document.getElementsByTagName('video')[0];
//           if (ele) ele.currentTime = currentTime;
//         },
//         args: [time],
//       });
//   });
// };

// 打开新的标签页：插件的设置页面
const openSettingPage = (queryParams) => {
  const queryStr = Object.entries(queryParams || {})
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  chrome.tabs.create({
    url: chrome.runtime.getURL(
      `./options.html${queryStr ? `?${queryStr}` : ''}`
    ),
  });
};

// 监听来自content-script ｜ popup 的消息
chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
  if (request.type === 'reload') {
    // 插件重新加载
    chrome.runtime.reload();
    sendResponse('reload-done');
  } else if (request.type === 'video-jump') {
    // videoJump(request.currentTime); // 不需要这种间接的方式
    sendResponse();
  } else if (request.type === 'open-setting-page') {
    openSettingPage(request.queryParams);
    sendResponse();
  } else if (request.type === 'download') {
    const { fileName, fileUrl, headers = {} } = request.data;
    biliDownloadProxyStart({ fileName, url: fileUrl, ...headers }, () => {
      // chrome.tabs.create({ url: fileUrl }); // 可以新打开一个标签页来下载
      sendResponse(); // 但是感觉不打开新的标签页会更好
    });
    return true; // 回复需要异步时，返回true
    // 无法触发chrome.declarativeNetRequest的请求拦截去做处理，只能下载一些不受限制的资源。例如前端代码已合成的视频文件
    // chrome.downloads.download({
    //   url: fileUrl,
    //   filename: fileName,
    //   headers,
    // }); // 需要权限 "permissions" : "downloads"
  } else sendResponse();
});

const initContentScripts = () => {
  // 核心 contentScript.bundle.js 已在 manifest 中静态声明，这里只管 Live2D：
  // 1. 自愈：注销历史版本遗留的、不在白名单内的动态注册（如旧 id 'content'）；
  // 2. 按 enableLive2d 开关对齐 live2d 的注册/注销状态。
  cleanupUnknownContentScripts()
    .then(
      () =>
        new Promise((resolve) =>
          chrome.storage.sync.get(['enableLive2d'], resolve)
        )
    )
    .then((result) => setLive2dEnabled(Boolean(result.enableLive2d)))
    .catch((e) => {
      console.error('[asoul] 初始化 content script 失败:', e);
    });
};

const initCOIsolation = () => {
  chrome.storage.sync.get(['enableCOIsolation'], function (result) {
    result.enableCOIsolation ? watchStart() : watchStop();
  });
};

function Start() {
  initContentScripts();
  initCOIsolation();
  biliDownloadProxyStop();
}

Start();

// 监听请求类型: 需要权限 "permissions" : webRequest
// chrome.webRequest.onBeforeSendHeaders.addListener(
//   function (details) {
//     // if (details.url?.includes('.mcdn.bilivideo.cn')) {
//     console.log('触发监听 ', details);
//     const headers = details.requestHeaders.map((i) => ({ ...i }));

//     // }

//     console.log('details', headers);
//     return { requestHeaders: headers };
//   },
//   { urls: ['<all_urls>'] }, // 监听所有URL的请求
//   ['requestHeaders', 'extraHeaders']
// );
