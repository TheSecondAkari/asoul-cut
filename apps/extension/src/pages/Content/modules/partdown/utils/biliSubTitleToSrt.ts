// 将b站的字幕格式数据，转成srt字幕文件

interface SubTitleContentItem {
  from: number; // s
  to: number; // s
  sid: number;
  location: number;
  content: string;
  music: number;
}

// 函数：将单个字幕对象转换为SRT格式的一项
function subtitleToSRTLine(sub) {
  const startTime = Math.floor(sub.from * 1000);
  const endTime = Math.floor(sub.to * 1000);
  // SRT格式的时间需要转换为 小时:分钟:秒,毫秒
  const formateTime = (ms) =>
    new Date(ms).toISOString().slice(11, 23).replace('.', ',');
  const start = formateTime(startTime);
  const end = formateTime(endTime);
  return `${start} --> ${end}\n${sub.content}\n\n`;
}

// 函数：将字幕数组转换为SRT文件内容
export function subtitlesToSRT(subtitles: SubTitleContentItem[]) {
  let srtContent = ''; // SRT文件通常以索引号1开始
  subtitles.forEach((sub, index) => {
    srtContent += `${index + 1}\n`;
    srtContent += subtitleToSRTLine(sub);
  });
  return srtContent;
}
