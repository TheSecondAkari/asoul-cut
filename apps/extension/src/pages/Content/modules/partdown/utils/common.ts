// 将视频文件保存到本地, 使用iframe进行下载文件的隔离【后续可能需要关注，iframe的下载行为可能会被认为是不合理的，关注chrome、edge协议】
export const downloadIframeId = 'as_cut-download-iframe';
export function downFileToLocal(fileName: string, blob?: Blob) {
  if (!blob) return;
  // 获取iframe元素
  var iframe = document.getElementById(downloadIframeId) as HTMLIFrameElement;
  if (iframe) {
    // 确保iframe有内容文档
    if (!iframe.contentWindow || !iframe.contentWindow.document) {
      iframe.src = 'about:blank'; // 确保iframe加载了一个新的空白文档
    }
    // 获取iframe的document对象
    var iframeDoc = iframe.contentWindow?.document;
    if (iframeDoc) {
      // 在iframe中创建一个a标签
      var link = iframeDoc.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = fileName; // 设置下载文件的名称
      // 将a标签添加到iframe的body中
      iframeDoc.body.appendChild(link);
      // 模拟点击事件来触发下载
      link.click();
      // 清理，撤销URL
      URL.revokeObjectURL(link.href);
      // 从iframe中移除a标签（可选，因为页面即将被替换）
      iframeDoc.body.removeChild(link);
    }
    // 可以选择清空iframe的内容或重新加载一个空白页面来确保没有残留（可选）
    iframe.src = 'about:blank';
  }
}

// 格式化时间时填充0
const fill0 = (str: string | number) => {
  const temp = `${str}`;
  return temp.length === 1 ? '0' + temp : temp;
};

// 格式化时间
export const formatTime = (rangeOne: number, needHour?: boolean) => {
  const seconds = rangeOne / 1000;
  const minutes = Math.floor(seconds / 60);
  const hour = Math.floor(minutes / 60);
  return (
    (hour || needHour ? `${fill0(hour)}:` : '') +
    fill0(minutes % 60) +
    ':' +
    fill0((seconds % 60).toFixed(0))
  );
};

// 获取url中全部参数的对象
export function getUrlAllParams() {
  // 解决乱码问题
  const url = decodeURI(window.location.href);
  const res: any = {};
  const url_data = url.split('?').length > 1 ? url.split('?')[1] : null;
  if (!url_data) return {};
  const params_arr = url_data.split('&');
  params_arr.forEach(function (item) {
    const [key, value] = item.split('=');
    res[key] = value;
  });
  return res;
}

// 获取数组中随机一个
export function getRandom(arr: any[]) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// 数字区间平均分块， 几等分
export function avgNumRange(range: [number, number], parts = 3) {
  const [s, e] = range;
  const avg = Math.floor((e - s) / parts);
  const list: [number, number][] = [];
  for (let i = 0; i < parts; i++) {
    if (i === 0) {
      list.push([s, s + avg]);
    } else {
      const lastNum: number = list[i - 1][1];
      list.push([lastNum + 1, i === parts - 1 ? e : lastNum + avg]);
    }
  }
  return list;
}

// 准确的计时器 diffTime ms
export function accurateTimer(fn: () => void, diffTime: number) {
  let lastTime = Date.now();
  let timer: any;
  const animloop = () => {
    //记录当前时间
    const nowTime = Date.now();
    // 当前时间-上次执行时间如果大于diffTime，那么执行动画，并更新上次执行时间
    if (nowTime - lastTime > diffTime) {
      lastTime = nowTime;
      fn();
    }
    //requestAnimationFrame效果
    timer = requestAnimationFrame(animloop);
  };
  animloop();

  return () => {
    cancelAnimationFrame(timer);
  };
}

// 获取视频文件头部信息长度
// 注意可能会出现只有画面、没有音频的素材文件，导致头部信息的tag数量不同
export function getVideoHeadByteLength(flvHead: any) {
  const [metaInfo, video1, audio1] = flvHead?.tags || [];
  const targetTag =
    audio1 && audio1.config.tagType !== video1.config.tagType ? audio1 : video1;

  const headByteLength =
    (targetTag?.config.currentOffset || 0) +
    (targetTag?.config.byteLength || 0); // head + 前3个tag

  return headByteLength;
}

// 时区
export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
// 和格林尼治时间相差的小时
export const diffHour = (new Date().getTimezoneOffset() / 60) * -1;
