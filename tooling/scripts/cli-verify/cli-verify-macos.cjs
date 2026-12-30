#!/usr/bin/env node
// macOS 公共 CLI 回归。只通过 CLI 操作测试任务；隔离、恢复和信号收尾由此入口负责。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { setTimeout: delay } = require('node:timers/promises');
const { verify: verifyText } = require('./cli-verify-text.cjs');
const { verify: verifySkill } = require('./cli-verify-skill.cjs');

const repo = path.resolve(__dirname, '../../..');
const app = path.join(repo, 'apps/desktop-tauri');
const phases = ['all', 'offline', 'contract', 'media', 'cancel'];
const options = { phase: 'all', bvid: 'BV1rR4y157pq', page: '2', cli: '', ffprobe: '', 'ffmpeg-source': 'bundled' };
const help = `macOS CLI 验证（Node >=18，无需配置 CLI 的 PATH）
用法：pnpm verify:cli [选项]
  --phase offline|contract|media|cancel|all   默认 all
  --phase skill    通过统一入口单独验证 skill 导出，需指定 --cli
  --cli PATH       指定原生 CLI（可位于 .app 包内）
  --bvid BV        默认 BV1rR4y157pq
  --page N         默认 2
  --ffprobe PATH   默认 PATH 中的 ffprobe，否则仓库 vendor
  --ffmpeg-source bundled|system            默认 bundled
兼容 Windows 参数名称：-Cli / -Bvid / -Page / -Phase。
offline 不访问账号、应用数据或网络；其他阶段要求已接受声明、已登录，
并先退出 GUI 与其他 CLI。日志/报告/成品：apps/desktop-tauri/.tmp/cli-verify/<时间戳>/
退出码：0 已执行用例通过；1 失败或受阻；2 预检失败；130 用户取消。
媒体/取消阶段会联网下载；原 cli-tasks 临时改名隔离，结束恢复。
`;

function parse(argv) {
  const aliases = { '-Cli': 'cli', '-Bvid': 'bvid', '-Page': 'page', '-Phase': 'phase' };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    if (['--help', '-h'].includes(argv[i])) { console.log(help); return false; }
    const [token, ...inline] = argv[i].split('=');
    const key = aliases[token] || (token.startsWith('--') ? token.slice(2) : '');
    if (!Object.hasOwn(options, key) || seen.has(key)) throw new Error(`未知或重复参数：${token}`);
    const value = inline.length ? inline.join('=') : argv[++i];
    if (!value || value.startsWith('-')) throw new Error(`${token} 缺少取值`);
    options[key] = value;
    seen.add(key);
  }
  if (!phases.includes(options.phase) || !/^[1-9]\d*$/.test(options.page) ||
      !/^BV[A-Za-z0-9]{10}$/.test(options.bvid) ||
      !['bundled', 'system'].includes(options['ffmpeg-source'])) throw new Error('阶段、BV、页码或 FFmpeg 来源无效');
  return true;
}
function executable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}
function fromPath(name) {
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean)
    .map(dir => path.resolve(dir, name)).find(executable);
}
function processes() {
  // comm 可含空格；先拆 PID，其余完整作为路径，避免包路径中的空格破坏判断。
  return execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' }).trim().split('\n')
    .map(line => line.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean)
    .filter(m => ['asoul-cut-cli', 'asoul-cut'].includes(path.basename(m[2])))
    .map(m => `${m[1]} ${m[2]}`);
}
function assertIdle() {
  const busy = processes();
  if (busy.length) throw new Error(`请先退出桌面 GUI 和其他 CLI：\n${busy.join('\n')}`);
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function json(result) {
  assert(!result.signal && !result.timedOut, `CLI 未正常结束：signal=${result.signal}, timeout=${result.timedOut}`);
  const doc = JSON.parse(result.stdout);
  assert(doc.v === 1 && doc.exitCode === result.code, 'JSON 协议版本或退出码与进程不一致');
  return doc;
}

let runDir, dataRoot, backup, quarantine, lock, locked = false, isolated = false, hadOriginal = false;
let interrupted = false, unsafe = false, index = 0;
const children = new Set();
const results = [];
function interrupt(job) {
  if (job.child.exitCode === null && job.child.signalCode === null && !job.sent) {
    job.sent = true;
    // 给 CLI 本身一次 SIGINT；由 Rust 等待下载和 FFmpeg 收尾，绝不以 SIGTERM 假装暂停。
    job.child.kill('SIGINT');
  }
}
process.on('SIGINT', () => { interrupted = true; for (const job of children) interrupt(job); });
process.on('SIGTERM', () => { interrupted = true; for (const job of children) interrupt(job); });

function start(args, { env = process.env, timeout = 1800000 } = {}) {
  if (interrupted) throw new Error('用户已取消');
  const stem = `${String(++index).padStart(3, '0')}`;
  const stdoutFile = path.join(runDir, 'logs', `${stem}.stdout.txt`);
  const stderrFile = path.join(runDir, 'logs', `${stem}.stderr.txt`);
  const out = fs.openSync(stdoutFile, 'wx');
  const err = fs.openSync(stderrFile, 'wx');
  fs.writeFileSync(path.join(runDir, 'logs', `${stem}.command.json`), JSON.stringify([options.cli, ...args]));
  const job = { child: null, events: [], sent: false, done: false, stem };
  const decoder = new StringDecoder('utf8');
  let eventBuffer = '', timer, forced;
  job.promise = new Promise((resolve, reject) => {
    // 独立 session，脚本所在终端的 Ctrl+C 不会给子 CLI 重复送信号。
    const child = spawn(options.cli, args, { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.child = child;
    children.add(job);
    child.stdout.on('data', chunk => fs.writeSync(out, chunk));
    child.stderr.on('data', chunk => {
      fs.writeSync(err, chunk);
      if (!args.includes('--json-events')) return;
      eventBuffer += decoder.write(chunk);
      const lines = eventBuffer.split('\n');
      eventBuffer = lines.pop();
      for (const line of lines.filter(Boolean)) {
        try { job.events.push(JSON.parse(line)); } catch { job.events.push({ type: 'invalid-json', raw: line }); }
      }
    });
    let spawnError;
    child.on('error', error => { spawnError = error; });
    child.on('close', (code, signal) => {
      clearTimeout(timer); clearTimeout(forced);
      job.done = true; children.delete(job);
      fs.closeSync(out); fs.closeSync(err);
      if (spawnError) reject(spawnError);
      else resolve({ code, signal, timedOut: !!job.timedOut, stdout: fs.readFileSync(stdoutFile, 'utf8'),
        stderr: fs.readFileSync(stderrFile, 'utf8'), events: job.events, log: `logs/${stem}` });
    });
    timer = setTimeout(() => {
      job.timedOut = true; interrupt(job);
      forced = setTimeout(() => {
        unsafe = true; child.kill('SIGKILL'); // 异常进程强退后，禁止自动移动/恢复任务目录。
      }, 60000);
    }, timeout);
  });
  return job;
}
async function stop(job) {
  if (!job.done) interrupt(job);
  const timer = setTimeout(() => { unsafe = true; job.child.kill('SIGKILL'); }, 60000);
  try { return await job.promise; } finally { clearTimeout(timer); }
}
async function run(args, config) { return start(args, config).promise; }
async function test(name, fn) {
  if (interrupted) throw new Error('用户已取消');
  try {
    const detail = await fn();
    results.push({ case: name, state: 'PASS', detail: detail || '' });
  } catch (error) {
    results.push({ case: name, state: error.empty ? 'SKIP' : error.blocked ? 'BLOCKED' : 'FAIL', detail: error.message });
  }
  const last = results.at(-1);
  console.log(`[${last.state}] ${name} ${last.detail}`);
}
function skip(name, detail) { results.push({ case: name, state: 'SKIP', detail }); console.log(`[SKIP] ${name} ${detail}`); }
function blocked(message) { const error = new Error(message); error.blocked = true; return error; }
async function items() {
  const r = await run(['tasks', 'list', '--json', '--limit', '500'], { timeout: 30000 });
  const d = json(r); assert(r.code === 0 && Array.isArray(d.items), 'tasks list 失败'); return d.items;
}
const source = () => [options.bvid, '-P', options.page];
const tool = () => ['--ffmpeg-source', options['ffmpeg-source']];
function clipTime(seconds) {
  const total = Math.floor(Math.max(0, seconds) + 0.5);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = value => String(value).padStart(2, '0');
  return h > 0 ? `${pad(h)}h${pad(m)}m${pad(s)}s` : `${pad(m)}m${pad(s)}s`;
}
function clipSuffix(range) {
  return `_${clipTime(range.startSeconds)}-${clipTime(range.endSeconds)}`;
}
function assertClipFilename(name, range, file, withRange) {
  const suffix = withRange ? clipSuffix(range) : '';
  const expected = `${name}${suffix}${path.extname(file)}`;
  assert(path.basename(file) === expected,
    `切片文件名不符：期望 ${expected}，实际 ${path.basename(file)}`);
}
async function exportMedia(name, kind = 'audio', extra = [], withRange = true) {
  const r = await run(['export', ...source(), '-k', kind, '--start', '0', '--end', '5',
    '--out', path.join(runDir, 'out'), '--name', name, ...tool(), ...extra,
    ...(!withRange ? ['--name-with-range', 'false'] : []), '--json-events']);
  const d = json(r), e = d.results?.[0];
  assert(r.code === 0 && e?.ok && e.taskId && e.result?.outputPath, `导出失败，见 ${r.log}：${JSON.stringify(d)}`);
  const file = e.result.outputPath;
  assert(fs.statSync(file).size > 0 && path.dirname(file) === path.join(runDir, 'out'), '主产物缺失或输出目录不符');
  assert(e.actualRange, '切片缺少实际区间，无法核对文件名');
  assertClipFilename(name, e.actualRange, file, withRange);
  assert(r.events.length > 0 && r.events.every((v, i) => v.v === 1 && v.seq === i + 1 && v.type !== 'invalid-json'), 'NDJSON 事件序列无效');
  return { r, d, e, file };
}
async function exportText(name, kind, range, extra = [], fullPath = null) {
  const r = await run(['export', ...source(), '-k', kind,
    ...(range ? ['--clip', '--start', String(range[0]), '--end', String(range[1])] : ['--full']),
    '--out', path.join(runDir, 'out'), '--name', name, ...extra, '--ffmpeg-source', 'system', '--json-events'],
  { env: { ...process.env, PATH: '' } });
  const d = json(r);
  let checked;
  try {
    checked = verifyText({ document: d, kind, range, fullPath, outputDirectory: path.join(runDir, 'out') });
  } catch (error) {
    error.message += `；见 ${r.log}`;
    throw error;
  }
  assert(r.events.length > 0 && r.events.every((event, i) => event.v === 1 && event.seq === i + 1 &&
    !['invalid-json', 'tool'].includes(event.type)), '文本 NDJSON 序列无效或调用了 FFmpeg');
  return { ...checked, entry: d.results[0], log: r.log };
}
function probe(file, kind, planned) {
  const info = JSON.parse(execFileSync(options.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8', timeout: 30000 }));
  fs.writeFileSync(path.join(runDir, 'logs', `${path.basename(file)}.ffprobe.json`), JSON.stringify(info, null, 2));
  const types = info.streams.map(s => s.codec_type);
  assert(types.includes('audio') && (kind !== 'video' || types.includes('video')), '成品缺少预期媒体轨');
  const duration = Number(info.format.duration);
  // 总时长粗核验；不把此容差或计划值当作任意切点/逐帧精确裁剪的证明。
  assert(Number.isFinite(duration) && duration > 0 && Math.abs(duration - planned) <= 0.5,
    `成品时长 ${duration}s 与计划 ${planned}s 相差超过 0.5s，需人工核验`);
  return `${duration}s；${info.streams.map(s => s.codec_name).join('+')}`;
}
function verifyVideoClip(m) {
  const range = m.e.actualRange;
  const boundary = m.r.events.find(e => e.type === 'boundary');
  const started = m.r.events.find(e => e.type === 'taskStart');
  const same = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.0005;
  assert(range && boundary?.taskId === m.e.taskId && started?.taskId === m.e.taskId,
    '实际计划、boundary 或 taskStart 事件缺失/任务不一致');
  assert(same(boundary.requested?.startSeconds, 0) && same(boundary.requested?.endSeconds, 5),
    'boundary 请求区间不是 0–5s');
  assert(Number.isFinite(range.startSeconds) && Number.isFinite(range.endSeconds) &&
    range.startSeconds >= 0 && range.endSeconds > range.startSeconds && range.endSeconds >= 4.9995,
    '实际区间无效或结束没有覆盖请求');
  // 请求 0 秒早于正数的首个 sidx 时间时，内核采用首个可用边界。
  // earliest_presentation_time 并非总是 0；不能把开始晚于 0 当作向外吸附失败，
  // 也不以放宽时间误差来冒充逐帧精度校验。此用例核对协议和成品粗时长。
  for (const actual of [boundary.actual, started.range]) {
    assert(same(actual?.startSeconds, range.startSeconds) && same(actual?.endSeconds, range.endSeconds),
      'boundary / taskStart / actualRange 计划区间不一致');
  }
  assert(boundary.snapped === !(same(range.startSeconds, 0) && same(range.endSeconds, 5)),
    'snapped 标记与计划区间不一致');
  const detail = probe(m.file, 'video', range.endSeconds - range.startSeconds);
  fs.writeFileSync(path.join(runDir, 'logs', 'clip-timing.json'), JSON.stringify({
    requested: boundary.requested, actual: range, measurement: detail,
    note: '请求 0 秒可采用正数的首个 sidx 边界；总时长核对不证明逐帧起止准确。'
  }, null, 2));
  for (const field of ['danmakuXmlPath', 'danmakuAssPath']) {
    assert(m.e.result[field] && fs.statSync(m.e.result[field]).size > 0,
      `伴随 ${field} 缺失或为空：${JSON.stringify(m.e.result.companionWarnings)}`);
  }
  if (m.e.result.subtitlePath) assert(fs.statSync(m.e.result.subtitlePath).size > 0, '附带字幕为空');
  else skip('附带字幕', `所选范围没有可导出的字幕：${JSON.stringify([m.e.warnings, m.e.result.companionWarnings])}`);
  return `请求 0–5s，计划 ${range.startSeconds}–${range.endSeconds}s，实测 ${detail}`;
}
async function clean(includeOutput = false) {
  assert(isolated, '禁止在未隔离的任务目录调用 clean');
  const r = await run(['tasks', 'clean', ...(includeOutput ? ['--include-output'] : []), '--json']);
  const d = json(r); assert(r.code === 0, `clean 失败：${r.stdout}`); return d;
}

async function offline() {
  for (const args of [[], ['--help'], ['--version'], ['auth', '--help'], ['auth', 'login', '--help'],
    ['resolve', '--help'], ['export', '--help'], ['tasks', '--help'], ['tasks', 'list', '--help'], ['tasks', 'rm', '--help'], ['tasks', 'clean', '--help']]) {
    await test(`帮助/版本 ${args.join(' ') || '(无参数)'}`, async () => {
      const r = await run(args, { timeout: 15000 }); assert(r.code === 0 && r.stdout.includes('asoul-cut-cli') && !r.stderr, `见 ${r.log}`);
      if (args.join(' ') === 'export --help') assert(r.stdout.includes('video|audio|subtitle|danmaku'), '帮助遗漏独立弹幕');
      if (args.join(' ') === '--help') assert(r.stdout.includes('skill export'), '根帮助遗漏 skill 导出');
      return r.log;
    });
  }
  const bad = [
    ['unknown'], ['--version', 'extra'], ['resolve'], ['resolve', ...source(), '--page', '0'],
    ['resolve', options.bvid, '--quality', '80'], ['resolve', options.bvid, '--all-parts=true'],
    ['export'], ['export', options.bvid, '--json-events'], ['export', options.bvid, '--kind', 'gif'],
    ['export', options.bvid, '--full', '--clip'], ['export', options.bvid, '--start', '10'],
    ['export', options.bvid, '--start', '20', '--end', '10'], ['export', options.bvid, '--start', '10', '--end', '10.01'],
    ['export', options.bvid, '--height-max', '1440'], ['export', options.bvid, '--ffmpeg-source', 'weird'],
    ['export', options.bvid, '--name-with-range'],
    ['export', options.bvid, '--name-with-range=weird'],
    ['export', '--recipe-file', 'x.json', '--clip'], ['export', '--resume', 'not-a-uuid'],
    ['export', '--resume', '11111111-1111-4111-8111-111111111111', '--out', '.'],
    ...['subtitle', 'danmaku'].flatMap(kind => ['--with-subtitle', '--with-danmaku']
      .map(flag => ['export', options.bvid, '--kind', kind, flag])),
    ['tasks', 'rm'], ['tasks', 'rm', 'bad'], ['tasks', 'list', '--limit', '0'],
    ['tasks', 'list', '--limit', '501'], ['tasks', 'list', '--status', 'bad'], ['tasks', 'list', 'extra'],
  ];
  for (const args of bad) await test(`参数拒绝 ${args.join(' ')}`, async () => {
    const r = await run([...args, '--json'], { timeout: 15000 }), d = json(r);
    assert(r.code === 2 && !r.stderr && d.status === 'failed' && d.error?.kind === 'INVALID_ARGUMENT', `见 ${r.log}：${r.stdout}`); return r.log;
  });
  verifySkill({ cli: options.cli, directory: runDir, onResult: item => {
    results.push(item);
    console.log(`[${item.state}] ${item.case} ${item.detail}`);
  } });
}
async function contract() {
  await test('resolve 非法来源', async () => {
    const r = await run(['resolve', 'not-a-bvid', '--json']), d = json(r);
    assert(r.code === 2 && d.error?.kind === 'INVALID_SOURCE', r.stdout); return r.log;
  });
  for (const args of [['tasks', 'rm'], ['export', '--resume']]) await test(`不存在卡片 ${args.join(' ')}`, async () => {
    const r = await run([...args, '11111111-1111-4111-8111-111111111111', '--json']), d = json(r);
    assert(r.code === 1 && JSON.stringify(d).includes('NOT_FOUND'), r.stdout); return r.log;
  });
  await test('system FFmpeg 不存在时明确报错', async () => {
    // 原生 CLI 可按绝对路径启动，清空子进程 PATH 只影响系统 FFmpeg 查找。
    const r = await run(['export', ...source(), '-k', 'audio', '--start', '0', '--end', '5',
      '--out', path.join(runDir, 'out'), '--name', 'missing-tool', '--ffmpeg-source', 'system', '--json'],
    { env: { ...process.env, PATH: '' } });
    assert(r.code === 5 && JSON.stringify(json(r)).includes('TOOL_MISSING'), r.stdout); return r.log;
  });
}
async function media(part) {
  await test('空目录 clean', async () => { await clean(); assert((await items()).length === 0, '空目录不为空'); });
  let mini;
  await test('AAC 5 秒切片 / NDJSON / ffprobe', async () => {
    mini = await exportMedia('verify-audio'); return `${probe(mini.file, 'audio', 5)}；${mini.r.log}`;
  });
  if (mini) {
    await test('completed alive=false / 完成任务 resume 幂等', async () => {
      const card = (await items()).find(c => c.id === mini.e.taskId);
      const before = fs.statSync(mini.file);
      const r = await run(['export', '--resume', mini.e.taskId, ...tool(), '--json']), d = json(r);
      assert(card?.status === 'completed' && card.alive === false && r.code === 0 &&
        d.results?.[0]?.skippedCompleted === true && fs.statSync(mini.file).mtimeMs === before.mtimeMs, '已完成任务被重复导出');
      return r.log;
    });
    await test('clean 默认保留成品 / 删除实际工作区', async () => {
      const card = (await items()).find(c => c.id === mini.e.taskId);
      await clean();
      assert(fs.existsSync(mini.file) && !(await items()).some(c => c.id === mini.e.taskId), '卡片未清理或成品被误删');
      if (card.recipe?.workspaceRoot) assert(!fs.existsSync(path.join(card.recipe.workspaceRoot, card.id)), '真实任务工作区仍存在');
    });
  }
  for (const command of ['rm', 'clean']) await test(`${command} --include-output`, async () => {
    const m = await exportMedia(`verify-${command}`);
    const r = await run(['tasks', command, ...(command === 'rm' ? [m.e.taskId] : []), '--include-output', '--json']);
    const d = json(r);
    assert(r.code === 0 && d.deleted >= 1 && !fs.existsSync(m.file) && !(await items()).some(c => c.id === m.e.taskId), r.stdout);
    return r.log;
  });
  await test('切片文件名可关闭区间后缀', async () => {
    const m = await exportMedia('verify-name-off', 'audio', [], false);
    const r = await run(['tasks', 'rm', m.e.taskId, '--include-output', '--json']);
    assert(r.code === 0 && !fs.existsSync(m.file), r.stdout);
    return `${path.basename(m.file)}；${m.r.log}`;
  });
  await test('视频边界事件 / 成品粗时长核对', async () => {
    const m = await exportMedia('verify-video', 'video', ['--with-subtitle', '--with-danmaku']);
    return verifyVideoClip(m);
  });
  await test('严格边界拒绝任意切点', async () => {
    const r = await run(['export', ...source(), '--start', '0.123456', '--end', '5',
      '--strict-boundaries', '--out', path.join(runDir, 'out'), '--name', 'verify-strict', ...tool(), '--json']);
    assert(r.code === 2 && JSON.stringify(json(r)).includes('边界'), r.stdout); return r.log;
  });
  const subtitle = part.catalog.subtitles?.[0];
  // 正常样本与 GUI 文本回归一样采用 27–95 秒；短样本缩短区间，仍从非零起点验证平移。
  const textRange = [Math.min(27, Math.floor(part.durationSeconds / 3)), Math.min(95, Math.floor(part.durationSeconds))];
  if (subtitle) {
    let full;
    await test('独立字幕完整 SRT / 无 FFmpeg', async () => {
      full = await exportText('verify-subtitle-full', 'subtitle', null, ['--subtitle-id', subtitle.id]);
      return `${subtitle.language} / ${subtitle.sourceKind}；${full.detail}；${full.log}`;
    });
    if (full) await test('独立字幕切片 SRT / 裁剪与时间归零', async () => {
      const clip = await exportText('verify-subtitle-clip', 'subtitle', textRange, ['--subtitle-id', subtitle.id], full.files[0]);
      return `${clip.detail}；${clip.log}`;
    }); else skip('独立字幕切片 SRT', '完整字幕前置未通过');
  } else {
    for (const scope of ['完整', '切片']) skip(`独立字幕${scope} SRT`, '此分 P 未提供字幕轨，未生成或伪造字幕');
  }
  let danmakuFull, danmakuClip;
  await test('独立弹幕完整 XML + ASS / 无 FFmpeg', async () => {
    danmakuFull = await exportText('verify-danmaku-full', 'danmaku', null);
    return `${danmakuFull.detail}；${danmakuFull.log}`;
  });
  if (danmakuFull) await test('独立弹幕切片 XML + ASS / 时间归零', async () => {
    danmakuClip = await exportText('verify-danmaku-clip', 'danmaku', textRange, [], danmakuFull.files[0]);
    return `${danmakuClip.detail}；${danmakuClip.log}`;
  }); else skip('独立弹幕切片 XML + ASS', '完整弹幕前置未通过');
  if (danmakuFull) await test('独立弹幕 clean 默认保留双文件', async () => {
    await clean();
    for (const exported of [danmakuFull, danmakuClip].filter(Boolean)) {
      assert(exported.files.every(file => fs.existsSync(file)) &&
        !(await items()).some(card => card.id === exported.entry.taskId), 'clean 误删弹幕文件或未删卡片');
    }
  });
  // 每种删除命令各用一次真实独立导出，避免只覆盖主 XML 而漏掉 ASS。
  for (const command of ['rm', 'clean']) await test(`独立弹幕 ${command} --include-output 删除双文件`, async () => {
    const exported = await exportText(`verify-danmaku-${command}`, 'danmaku', null);
    const r = await run(['tasks', command, ...(command === 'rm' ? [exported.entry.taskId] : []), '--include-output', '--json']);
    const d = json(r);
    assert(r.code === 0 && d.deleted >= 1 && exported.files.every(file => !fs.existsSync(file)) &&
      !(await items()).some(card => card.id === exported.entry.taskId), '独立弹幕删除遗漏 XML/ASS 或卡片');
    return r.log;
  });
  await test('运行中 busy / clean 跳过存活卡片', async () => {
    const job = start(['export', ...source(), '--full', '--out', path.join(runDir, 'out'),
      '--name', 'verify-busy', ...tool(), '--json-events']);
    try {
      let card;
      const deadline = Date.now() + 45000;
      while (!job.done && Date.now() < deadline && !interrupted) {
        card = (await items()).find(c => c.alive);
        if (card) break;
        await delay(400);
      }
      if (!card) throw blocked('未观察到存活卡片：任务可能太快或启动失败，见最新日志');
      const r = await run(['tasks', 'rm', card.id, '--json']);
      assert(r.code === 6 && JSON.stringify(json(r)).includes('TASK_BUSY'), '任务已完成或未拒绝运行中删除；需复核日志');
      const d = await clean();
      assert(d.skippedAlive >= 1 && (await items()).some(c => c.id === card.id), 'clean 没有跳过存活任务');
      return r.log;
    } finally { await stop(job); }
  });
  await clean();
}
async function cancel() {
  await clean();
  const recipe = path.join(runDir, 'cancel-recipe.json');
  // 六个短任务提供准备阶段的取消窗口，恢复时避免下载六份完整长视频。
  fs.writeFileSync(recipe, JSON.stringify(Array.from({ length: 6 }, (_, i) => ({
    bvid: options.bvid, page: Number(options.page), kind: 'audio', scope: 'clip',
    start: 0, end: 5, out: path.join(runDir, 'out'), name: `verify-cancel-${i + 1}`
  })), null, 2));
  let batch;
  await test('批次中途 SIGINT / 退出 130 / paused', async () => {
    const job = start(['export', '--recipe-file', recipe, ...tool(), '--json-events']);
    let first;
    try {
      let ready = false;
      const deadline = Date.now() + 180000;
      while (!job.done && Date.now() < deadline && !interrupted) {
        const id = job.events.find(e => e.type === 'batch')?.batchId;
        const cards = (await items()).filter(c => id && c.batchId === id);
        first = cards.find(c => c.status === 'completed');
        if (first && cards.some(c => c.alive)) { ready = true; break; }
        await delay(400);
      }
      if (!ready) throw blocked('未观察到至少一项完成且下一项存活的取消窗口');
      const firstStat = fs.statSync(first.result.outputPath);
      const r = await stop(job), d = json(r);
      assert(r.code === 130 && d.status === 'cancelled' && d.batchId && d.remaining >= 1, `取消终态不符：${r.stdout}`);
      const cards = (await items()).filter(c => c.batchId === d.batchId);
      assert(cards.length === 6 && cards.some(c => c.status === 'paused') && !cards.some(c => c.alive), '未保留完整卡片或暂停收尾不符');
      batch = { id: d.batchId, first: first.result.outputPath, mtime: firstStat.mtimeMs };
      return `批次 ${d.batchId}，剩余 ${d.remaining}；${r.log}`;
    } finally { await stop(job); }
  });
  if (batch) await test('resume-batch 跳过完成项并补齐六份产物', async () => {
    const r = await run(['export', '--resume-batch', batch.id, ...tool(), '--json']), d = json(r);
    // 使用实际结果路径，避免文件名追加区间后把成功成品漏计。
    const entries = d.results || [];
    const files = entries.map(entry => entry.result?.outputPath);
    assert(r.code === 0 && d.status === 'success' && d.remaining === 0 && d.skippedCompleted >= 1 &&
      entries.length === 6 && entries.every(entry => entry.ok && entry.batchId === batch.id) &&
      files.every(file => typeof file === 'string' && path.dirname(file) === path.join(runDir, 'out') &&
        path.extname(file) === '.m4a' && fs.statSync(file).size > 0) &&
      new Set(files).size === 6 && fs.statSync(batch.first).mtimeMs === batch.mtime, r.stdout);
    for (let i = 0; i < entries.length; i++) {
      assertClipFilename(`verify-cancel-${i + 1}`, entries[i].actualRange, files[i], true);
      probe(files[i], 'audio', 5);
    }
    return `${files.length} 个非空可探测成品；${r.log}`;
  }); else skip('resume-batch', '取消前置未通过，未把重跑新任务当成续传');
}

function isolate() {
  assertIdle();
  if (fs.existsSync(dataRoot)) {
    assert(fs.lstatSync(dataRoot).isDirectory() && !fs.lstatSync(dataRoot).isSymbolicLink(), 'cli-tasks 是链接或非目录，拒绝改名');
    fs.renameSync(dataRoot, backup); hadOriginal = true;
  }
  isolated = true; // mkdir 失败也必须恢复刚改名的原目录。
  fs.mkdirSync(dataRoot, { mode: 0o700 });
  console.log(`已隔离任务；原记录备份：${hadOriginal ? backup : '原目录不存在'}\n测试目录：${dataRoot}`);
}
function restore() {
  if (!isolated) return;
  assert(!unsafe && children.size === 0, `异常进程未确认收尾，保留测试目录和原备份：${backup}`);
  assertIdle();
  // 不递归删除任何任务目录/guard。先同盘归档测试目录，再恢复原记录，避免跨盘 rename。
  if (fs.existsSync(dataRoot)) fs.renameSync(dataRoot, quarantine);
  if (hadOriginal) fs.renameSync(backup, dataRoot);
  isolated = false;
  console.log(`原 CLI 记录已恢复；本次任务快照：${quarantine}`);
}
function report(exitCode) {
  const summary = { version: 1, phase: options.phase, cli: options.cli, exitCode,
    runDir, originalTasksRestored: !isolated, backup, testTaskSnapshot: quarantine,
    realNetworkTests: options.phase !== 'offline', results };
  fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(summary, null, 2));
  const cell = s => String(s || '').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
  fs.writeFileSync(path.join(runDir, 'report.md'), [
    '# macOS CLI 验证报告', '', `- 阶段：${options.phase}`, `- CLI：${options.cli}`,
    `- 退出码：${exitCode}`, `- 原 CLI 任务恢复：${!isolated}`, `- 备份：${backup || '无'}`,
    `- 测试任务快照：${quarantine || '无'}`, '', '| 用例 | 结果 | 证据 |', '| --- | --- | --- |',
    ...results.map(r => `| ${cell(r.case)} | ${r.state} | ${cell(r.detail)} |`),
    '', 'PASS 为实际执行通过；SKIP 为样本没有对应轨道/前置不足；BLOCKED 为未完成验证。',
    '切片的实际采用区间是计划值；ffprobe 总时长不能证明逐帧起止准确。',
  ].join('\n'));
  console.log(`\n报告：${path.join(runDir, 'report.md')}\n结果：${results.filter(r => r.state === 'PASS').length} 通过 / ${results.filter(r => ['FAIL', 'BLOCKED'].includes(r.state)).length} 失败或受阻 / ${results.filter(r => r.state === 'SKIP').length} 未执行`);
}
async function main() {
  let exitCode = 2;
  try {
    if (!parse(process.argv.slice(2))) { exitCode = 0; return; }
    assert(process.platform === 'darwin', '此实现仅适用于 macOS');
    assert(Number(process.versions.node.split('.')[0]) >= 18, '需要 Node >=18');
    options.cli = options.cli ? path.resolve(options.cli) : [
      path.join(app, 'release/artifacts/darwin-universal/asoul-cut-mac-universal/A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli'),
      '/Applications/A-SOUL Cut.app/Contents/MacOS/asoul-cut-cli',
      path.join(app, 'src-tauri/target/debug/asoul-cut-cli'), fromPath('asoul-cut-cli'),
    ].find(file => file && executable(file));
    assert(options.cli && executable(options.cli), '找不到 CLI，请用 --cli 指定完整入口');
    const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
    runDir = path.join(app, '.tmp/cli-verify', stamp);
    fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(runDir, 'out'));
    console.log(`CLI：${options.cli}\n报告目录：${runDir}`);
    if (options.phase === 'offline') {
      await offline();
    } else {
      assertIdle();
      dataRoot = path.join(os.homedir(), 'Library/Application Support/com.asoulcut.desktop.tauri/cli-tasks');
      backup = `${dataRoot}.bak-${stamp}`; quarantine = `${dataRoot}.verify-${stamp}`;
      lock = path.join(path.dirname(dataRoot), 'cli-verify.lock');
      fs.mkdirSync(path.dirname(dataRoot), { recursive: true });
      try { fs.mkdirSync(lock, { mode: 0o700 }); } catch (error) {
        throw new Error(`无法获取验证锁 ${lock}：${error.message}。不要并行运行；上次强退后需确认无相关进程再人工处理。`);
      }
      locked = true;
      fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, runDir, token: randomUUID() }));
      const auth = await run(['auth', 'status', '--json'], { timeout: 60000 }), status = json(auth);
      assert(auth.code === 0 && status.loggedIn, `登录/声明/网络预检失败：${auth.stdout}；请在终端 auth status 核对。不会自动接受声明或注销。`);
      options.ffprobe = options.ffprobe ? path.resolve(options.ffprobe) :
        fromPath('ffprobe') || path.join(repo, 'vendor/ffmpeg/darwin-universal/ffprobe');
      if (['all', 'media', 'cancel'].includes(options.phase)) assert(executable(options.ffprobe), '找不到可执行 ffprobe，请指定 --ffprobe');
      const resolved = await run(['resolve', ...source(), '--json'], { timeout: 120000 });
      const doc = json(resolved), part = doc.resolvedParts?.find(p => p.page === Number(options.page));
      assert(resolved.code === 0 && part && part.durationSeconds >= 10, `样本解析失败或分 P 不足 10 秒：${resolved.stdout}`);
      results.push({ case: '登录与在线 resolve', state: 'PASS', detail: `${doc.video.title} P${options.page} / ${part.durationSeconds}s；${resolved.log}` });
      isolate();
      if (['all', 'contract'].includes(options.phase)) { await offline(); await contract(); }
      // 工具缺失等参数探测会留下失败卡片；媒体用例从空测试目录开始。
      await clean();
      if (['all', 'media'].includes(options.phase)) await media(part);
      if (['all', 'cancel'].includes(options.phase)) await cancel();
      if (!interrupted) await clean();
    }
    exitCode = results.some(r => ['FAIL', 'BLOCKED'].includes(r.state)) ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    results.push({ case: '执行/预检', state: interrupted ? 'BLOCKED' : 'FAIL', detail: error.message });
    exitCode = interrupted ? 130 : 2;
  } finally {
    for (const job of [...children]) {
      try { await stop(job); } catch (error) { unsafe = true; console.error(error.message); }
    }
    try { restore(); } catch (error) {
      exitCode = interrupted ? 130 : 1;
      results.push({ case: '恢复原任务记录', state: 'FAIL', detail: error.message });
      console.error(`恢复未完成：${error.message}\n不要删除原备份 ${backup}`);
    }
    if (locked && !isolated) {
      try { fs.unlinkSync(path.join(lock, 'owner.json')); fs.rmdirSync(lock); } catch (error) {
        exitCode = 1;
        results.push({ case: '移除验证锁', state: 'FAIL', detail: error.message });
      }
    }
    if (interrupted) exitCode = 130;
    if (runDir) report(exitCode);
    process.exitCode = exitCode;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
