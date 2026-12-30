import JSON5 from 'json5';

/**
 * 从html文本提取 playurlSSRData 对象
 * @param {string} html 完整html片段
 * @returns {string|null} 对象JSON字符串
 */
function extractPlayurlSSRDataStr(html: string) {
  // 匹配 const playurlSSRData = { ... }; 多行对象
  const reg =
    /const playurlSSRData\s*=\s*(\{[\s\S]*?\})(?=\s*;?\s*window\.__PLAYURL_HYDRATE_DATA__)/;
  const match = html.match(reg);
  return match ? match[1] : null;
}

function getPlayurlSSRData(html: string) {
  const dataStr = extractPlayurlSSRDataStr(html);
  if (!dataStr) return null;
  // 包装成表达式执行，得到原生对象
  try {
    let data = JSON5.parse(dataStr);
    return data;
  } catch (error) {
    console.log('error', error);
    return null;
  }
}

export const getBangumiPlayInfo = async () => {
  try {
    let htmlText = await (await window.fetch(window.location.href)).text();
    const playurlSSRData = getPlayurlSSRData(htmlText);
    console.log('playurlSSRData', playurlSSRData);
    return playurlSSRData?.data?.result;
  } catch (i) {}
};

// start 参考api信息 -- 勿删除

// playurlSSRData
// window.__PLAYURL_HYDRATE_DATA__

// async function W(e) {
//   // 方式1：尝试读取 window.__PLAYURL_HYDRATE_DATA__（新版页面）
//   if (e === 'next2025' && window.__PLAYURL_HYDRATE_DATA__) {
//     return {
//       data: window.__PLAYURL_HYDRATE_DATA__,
//       code: 0,
//       status: 'success',
//     };
//   }
//   // 方式2：解析 __INITIAL_STATE__（旧版React SSR）
//   const d = await fetch(window.location.href, V).text();
//   const o = d.match(/<script>window\.__INITIAL_STATE__=(.+?)<\/script>/);
//   if (o && o[1]) {
//     const N = JSON.parse(o[1].replace());
//     return { code: E.OK, data: N };
//   }
//   // 方式3：解析 __NEXT_DATA__（Next.js 页面）
//   const a = d.match(
//     /<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/
//   );
//   if (a && a[1]) {
//     const t = JSON.parse(a[1]).props.pageProps.dehydratedState.queries[0].state;
//     return t;
//   }

//   return { code: E.INVALID_RESPONSE, message: '获取视频信息失败' };
// }
// // 获取视频信息
// fetch(
//   'https://www.bilibili.com/bangumi/play/ep7911?from_spmid=666.25.episode.0',
//   {
//     headers: {
//       accept:
//         'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
//       'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
//       'cache-control': 'max-age=0',
//       priority: 'u=0, i',
//       'sec-ch-ua':
//         '"Google Chrome";v="149", "Chromium";v="149", "Not)A;Brand";v="24"',
//       'sec-ch-ua-mobile': '?0',
//       'sec-ch-ua-platform': '"Windows"',
//       'sec-fetch-dest': 'document',
//       'sec-fetch-mode': 'navigate',
//       'sec-fetch-site': 'same-origin',
//       'sec-fetch-user': '?1',
//       'upgrade-insecure-requests': '1',
//     },
//     referrer: 'https://www.bilibili.com/anime/?spm_id_from=333.1007.0.0',
//     body: null,
//     method: 'GET',
//     mode: 'cors',
//     credentials: 'include',
//   }
// );

// // 获取合集列表
// fetch('https://api.bilibili.com/pgc/view/web/ep/list?ep_id=7905', {
//   headers: {
//     accept: 'application/json, text/plain, */*',
//     'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
//     priority: 'u=1, i',
//     'sec-ch-ua':
//       '"Google Chrome";v="149", "Chromium";v="149", "Not)A;Brand";v="24"',
//     'sec-ch-ua-mobile': '?0',
//     'sec-ch-ua-platform': '"Windows"',
//     'sec-fetch-dest': 'empty',
//     'sec-fetch-mode': 'cors',
//     'sec-fetch-site': 'same-site',
//   },
//   referrer:
//     'https://www.bilibili.com/bangumi/play/ep7905?from_spmid=666.25.episode.0',
//   body: null,
//   method: 'GET',
//   mode: 'cors',
//   credentials: 'include',
// });

// end 参考api信息 -- 勿删除
