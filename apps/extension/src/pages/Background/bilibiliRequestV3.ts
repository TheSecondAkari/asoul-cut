const bilibiliReqRules: chrome.declarativeNetRequest.Rule[] = [
  {
    id: 1,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Opener-Policy',
          operation: 'set',
          value: 'same-origin',
        },
        {
          header: 'Cross-Origin-Embedder-Policy',
          operation: 'set',
          value: 'require-corp',
        },
      ],
    },
    condition: {
      regexFilter: 'www.bilibili.com/video|www.bilibili.com/festival',
      resourceTypes: ['main_frame'],
    },
  },
  {
    id: 2,
    priority: 2,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Embedder-Policy',
          operation: 'set',
          value: 'require-corp',
        },
      ],
    },
    condition: {
      regexFilter: 'hdslb.com|www.bilibili.com',
      resourceTypes: ['sub_frame'],
    },
  },
  {
    id: 3,
    priority: 3,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Resource-Policy',
          operation: 'set',
          value: 'cross-origin',
        },
      ],
    },
    condition: {
      urlFilter: 'hdslb.com',
      resourceTypes: ['image', 'script'],
    },
  },
  {
    id: 4,
    priority: 3,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Resource-Policy',
          operation: 'set',
          value: 'cross-origin',
        },
      ],
    },
    condition: {
      regexFilter: 'api.bilibili.com|interface.bilibili.com',
      resourceTypes: ['image', 'script'],
    },
  },
  {
    id: 5,
    priority: 3,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Resource-Policy',
          operation: 'set',
          value: 'cross-origin',
        },
      ],
    },
    condition: {
      urlFilter: 'data.bilibili.com',
      resourceTypes: ['ping'],
    },
  },
  {
    id: 6,
    priority: 3,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Resource-Policy',
          operation: 'set',
          value: 'cross-origin',
        },
      ],
    },
    condition: {
      urlFilter: 'data.bilibili.com/log/web',
      resourceTypes: ['xmlhttprequest'],
    },
  },
  {
    id: 7,
    priority: 3,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        {
          header: 'Cross-Origin-Embedder-Policy',
          operation: 'set',
          value: 'require-corp',
        },
        {
          header: 'Cross-Origin-Resource-Policy',
          operation: 'set',
          value: 'cross-origin',
        },
      ],
    },
    condition: {
      regexFilter: 'bilibili.com', // 'message.bilibili.com|t.bilibili.com',
      resourceTypes: ['sub_frame'],
    },
  },
] as any;

// 处理 sharedArrayBuffer 的处理
export const watchStart = (callback: () => void) => {
  chrome.declarativeNetRequest.updateDynamicRules(
    {
      addRules: bilibiliReqRules,
      removeRuleIds: bilibiliReqRules.map((item) => item.id),
    },
    callback
  );
};

// 处理 sharedArrayBuffer 的处理
export const watchStop = (callback: () => void) => {
  chrome.declarativeNetRequest.updateDynamicRules(
    {
      removeRuleIds: bilibiliReqRules.map((item) => item.id),
    },
    callback
  );
};

const downloadRuleId = 12;

// 处理下载的拦截处理
export const biliDownloadProxyStart = (
  params: {
    url: string;
    fileName: string;
    origin: string;
    referer: string;
    cookie: string;
  },
  callback: (...args: string[]) => void
) => {
  const { url, fileName, origin, referer, cookie } = params;
  const rules: any = [
    {
      id: downloadRuleId,
      priority: 1,
      condition: {
        regexFilter: 'mcdn.bilivideo.cn|.bilivideo.com',
        resourceTypes: ['main_frame'],
      },
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          {
            header: 'Content-Disposition',
            operation: 'set',
            value: `attachment;filename="${fileName}"`,
          },
        ],
        requestHeaders: [
          { header: 'Origin', operation: 'set', value: origin },
          { header: 'Referer', operation: 'set', value: referer },
          { header: 'Cookie', operation: 'set', value: cookie },
        ].filter((item) => Boolean(item.value)),
      },
    },
  ];
  chrome.declarativeNetRequest.updateDynamicRules(
    {
      addRules: rules,
      removeRuleIds: rules.map((item) => item.id),
    },
    callback
  );
};

// 处理下载的拦截处理
export const biliDownloadProxyStop = (
  callback: (...args: string[]) => void
) => {
  chrome.declarativeNetRequest.updateDynamicRules(
    {
      removeRuleIds: [downloadRuleId],
    },
    callback
  );
};
