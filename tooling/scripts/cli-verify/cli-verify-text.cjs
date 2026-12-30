// CLI 回归中 Windows/macOS 共用的文本成品核验；只读取指定测试输出，不访问应用数据。
const fs = require('node:fs');
const path = require('node:path');

function assert(ok, message) { if (!ok) throw new Error(message); }
const near = (a, b, tolerance = 0.002) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
function timestamp(value) {
  const match = value.match(/^(\d+):([0-5]\d):([0-5]\d)[,.](\d{2,3})$/);
  assert(match, `无效文本时间戳：${value}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4]}`);
}
function srt(text) {
  return text.replace(/\r\n/g, '\n').trim().split(/\n\n(?=\d+\n)/).map((block, index) => {
    const match = block.match(/^(\d+)\n(\S+) --> (\S+)\n([\s\S]*)$/);
    assert(match && Number(match[1]) === index + 1, 'SRT 编号或正文结构无效');
    const from = timestamp(match[2]), to = timestamp(match[3]);
    assert(to >= from, 'SRT 时间倒置');
    return { from, to, content: match[4].trim() };
  });
}
function xml(text) {
  assert(text.startsWith('<?xml') && /<i>[\s\S]*<\/i>\s*$/.test(text), '弹幕 XML 头或根节点缺失');
  const rows = [...text.matchAll(/<d p="([^"]+)">([\s\S]*?)<\/d>/g)].map(match => {
    const fields = match[1].split(',');
    const time = Number(fields[0]);
    assert(fields.length === 8 && Number.isFinite(time) && time >= 0 && /^[1-6]$/.test(fields[1]), '弹幕 XML 属性无效');
    return { time, id: fields[7] };
  });
  assert(rows.length > 0 && rows.length === (text.match(/<d p=/g) || []).length, '弹幕 XML 没有有效正文');
  return rows;
}
function verify({ document: doc, kind, outputDirectory, range = null, fullPath = null }) {
  assert(['subtitle', 'danmaku'].includes(kind), '仅支持文本核验');
  assert(doc.v === 1, 'JSON 协议版本无效');
  const entry = doc.results?.[0], result = entry?.result;
  if (doc.exitCode === 1 && entry?.error?.kind === (kind === 'danmaku' ? 'EMPTY_DANMAKU' : 'EMPTY_SUBTITLE')) {
    const error = new Error('所选范围没有可导出的文本；未验证非空成品');
    error.empty = true;
    throw error;
  }
  assert(doc.exitCode === 0 && doc.status === 'success' && entry?.ok && entry.taskId && result, '文本导出未成功');
  assert(result.outputKind === kind && result.scope === (range ? 'clip' : 'full'), '文本 kind/scope 不符');
  assert(entry.tool === null, '文本导出不应使用 FFmpeg');
  if (range) {
    assert(near(entry.actualRange?.startSeconds, range[0]) && near(entry.actualRange?.endSeconds, range[1]) &&
      near(result.durationSeconds, range[1] - range[0]), '文本切片区间被吸附或计划不符');
  } else assert(entry.actualRange == null, '完整文本不应带切片区间');
  const files = kind === 'danmaku' ? [result.danmakuXmlPath, result.danmakuAssPath] : [result.outputPath];
  for (const file of files) {
    assert(typeof file === 'string' && path.isAbsolute(file) &&
      path.resolve(path.dirname(file)) === path.resolve(outputDirectory), '文本成品超出测试输出目录');
    assert(fs.statSync(file).isFile() && fs.statSync(file).size > 0, '文本成品缺失或为空');
  }
  const duration = range ? range[1] - range[0] : null;
  let detail;
  if (kind === 'subtitle') {
    assert(path.extname(files[0]) === '.srt', '字幕扩展名不是 SRT');
    const cues = srt(fs.readFileSync(files[0], 'utf8'));
    if (range) {
      assert(cues.every(cue => cue.from >= 0 && cue.to <= duration + 0.001), '切片字幕超出归零后的区间');
      assert(fullPath, '切片字幕缺少完整成品作为对照');
      const expected = srt(fs.readFileSync(fullPath, 'utf8')).filter(cue => cue.to > range[0] && cue.from < range[1]);
      assert(expected.length === cues.length && cues.every((cue, i) =>
        cue.content === expected[i].content && near(cue.from, Math.max(0, expected[i].from - range[0])) &&
        near(cue.to, Math.min(duration, expected[i].to - range[0]))), '切片 SRT 的筛选、裁剪或时间归零不符');
    }
    detail = `${cues.length} 条 SRT`;
  } else {
    assert(result.sourceBytes === 0 && result.outputPath === files[0] && path.extname(files[0]) === '.xml' &&
      files[1] === files[0].slice(0, -4) + '.ass' && !result.subtitlePath, '独立弹幕双文件或零媒体下载契约不符');
    const rows = xml(fs.readFileSync(files[0], 'utf8'));
    const ass = fs.readFileSync(files[1], 'utf8');
    assert(ass.includes('[Script Info]') && ass.includes('[V4+ Styles]') && ass.includes('[Events]'), 'ASS 结构不完整');
    const dialogues = [...ass.matchAll(/^Dialogue: \d+,([^,]+),([^,]+),/gm)];
    assert(dialogues.length > 0, 'ASS 没有可显示的弹幕');
    for (const match of dialogues) {
      const from = timestamp(match[1]), to = timestamp(match[2]);
      // ASS 受防重叠排布影响，条数不必与 XML 相同；5/8 秒显示尾部可越过切片末端。
      assert(from >= 0 && (near(to - from, 5, 0.011) || near(to - from, 8, 0.011)), 'ASS 显示时间无效');
      assert(rows.some(row => near(row.time, from, 0.011)), 'ASS 起点没有对应的 XML 弹幕');
      if (range) assert(from <= duration + 0.061, 'ASS 出现区间外的弹幕起点');
    }
    if (range) {
      assert(rows.every(row => row.time <= duration + 0.051), 'XML 出现区间外弹幕');
      assert(fullPath, '切片弹幕缺少完整成品作为对照');
      const original = new Map(xml(fs.readFileSync(fullPath, 'utf8')).map(row => [row.id, row]));
      const common = rows.filter(row => original.has(row.id));
      // 当前池可能在两次请求之间变化，仅用共有 ID 核对平移，不要求总条数完全相同。
      assert(common.length > 0 && common.every(row => {
        const time = original.get(row.id).time;
        return time >= range[0] - 0.051 && time <= range[1] + 0.051 && near(row.time, Math.max(0, time - range[0]));
      }), '弹幕切片缺少共有 ID，或筛选/时间归零不符');
    }
    detail = `${rows.length} 条 XML / ${dialogues.length} 条 ASS`;
  }
  return { files, detail: `${detail}；${range ? `请求/采用 ${range[0]}–${range[1]}s，时间已归零` : '完整导出'}；未使用 FFmpeg` };
}

module.exports = { verify };
if (require.main === module) {
  try {
    console.log(JSON.stringify(verify(JSON.parse(fs.readFileSync(0, 'utf8')))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error.empty ? 3 : 1;
  }
}
