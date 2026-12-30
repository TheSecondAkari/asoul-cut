#!/usr/bin/env node
// 两平台共用的 skill 导出回归；只操作本次测试目录，不访问账号或 Agent 安装目录。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { inspectArchive } = require('../tauri/archive.cjs');

const app = path.resolve(__dirname, '../../../apps/desktop-tauri');
function assert(ok, message) { if (!ok) throw new Error(message); }
function canonical(file) {
  // 与 CLI 输出的普通 Windows 盘符/UNC 路径比较，Mac 则解析 /var、/tmp 等系统链接。
  return fs.realpathSync(file).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
}

function verify({ cli, directory, onResult = () => {} }) {
  const results = [];
  const suite = fs.mkdtempSync(path.join(directory, 'skill-'));
  const logs = path.join(suite, 'logs');
  const moved = path.join(suite, "移动应用 中文 ' & $");
  fs.mkdirSync(logs);
  fs.mkdirSync(moved);
  const copy = path.join(moved, process.platform === 'win32' ? 'asoul-cut-cli.exe' : 'asoul-cut-cli');
  fs.copyFileSync(cli, copy, fs.constants.COPYFILE_EXCL);
  if (process.platform !== 'win32') fs.chmodSync(copy, 0o755);
  let index = 0, version, exported;

  function run(args, executable = copy) {
    const stem = String(++index).padStart(3, '0');
    fs.writeFileSync(path.join(logs, `${stem}.command.json`), JSON.stringify([executable, ...args]));
    const result = spawnSync(executable, args, {
      cwd: suite, env: { ...process.env, PATH: '' }, encoding: 'utf8', timeout: 15000,
    });
    fs.writeFileSync(path.join(logs, `${stem}.stdout.txt`), result.stdout || '');
    fs.writeFileSync(path.join(logs, `${stem}.stderr.txt`), result.stderr || '');
    assert(!result.error && !result.signal && result.status !== null,
      `CLI 未正常结束：${result.error?.message || result.signal}；${logs}/${stem}`);
    return { ...result, log: path.join(logs, stem) };
  }
  function document(result, exitCode) {
    const doc = JSON.parse(result.stdout);
    assert(result.status === exitCode && doc.v === 1 && doc.exitCode === exitCode &&
      doc.status === (exitCode === 0 ? 'success' : 'failed') && !result.stderr,
    `JSON 协议/退出码/静默 stderr 不符；${result.log}：${result.stdout}`);
    return doc;
  }
  function test(name, fn) {
    let item;
    try {
      item = { case: `O16 ${name}`, state: 'PASS', detail: fn() || '' };
    } catch (error) {
      item = { case: `O16 ${name}`, state: 'FAIL', detail: error.message };
    }
    results.push(item);
    onResult(item);
  }
  for (const args of [['skill', '--help'], ['skill', 'export', '--help']]) {
    test(`帮助 ${args.join(' ')}`, () => {
      const result = run(args);
      assert(result.status === 0 && result.stdout.includes('skill export') &&
        result.stdout.includes('--output') && !result.stderr, `帮助缺失或失败；${result.log}`);
      return result.log;
    });
  }
  for (const [name, args] of [
    ['缺少 output', []],
    ['非 ZIP 输出', ['--output', 'bad.txt']],
    ['多余位置参数', ['--output', 'unused.zip', 'extra']],
    ['不支持 json-events', ['--output', 'unused.zip', '--json-events']],
    ['不接受下载声明开关', ['--output', 'unused.zip', '--accept-disclaimer']],
    ['帮助不支持 JSON', ['--help']],
    ['重复 output', ['--output', 'a.zip', '--output', 'b.zip']],
  ]) {
    test(`参数拒绝：${name}`, () => {
      const result = run(['skill', 'export', ...args, '--json']);
      assert(document(result, 2).error?.kind === 'INVALID_ARGUMENT', `错误分类不符；${result.log}`);
      return result.log;
    });
  }
  test('移动副本导出 / ZIP 版本、入口与相对引用', () => {
    const v = run(['--version']);
    version = v.stdout.trim().match(/^asoul-cut-cli (\d+\.\d+\.\d+)$/)?.[1];
    assert(v.status === 0 && version && !v.stderr, `无法获取实际 CLI 版本；${v.log}`);
    const result = run(['skill', 'export', '--output', 'skill 中文.zip', '--json']);
    const doc = document(result, 0);
    exported = path.join(suite, 'skill 中文.zip');
    assert(doc.version === version && path.isAbsolute(doc.cliPath) && path.isAbsolute(doc.outputPath) &&
      canonical(doc.cliPath) === canonical(copy) && canonical(doc.outputPath) === canonical(exported),
    `版本或路径不对应当前 CLI；${result.log}`);
    const entries = inspectArchive(exported, { includeContent: true });
    const files = new Map(entries.map(entry => [entry.name, entry.content.toString('utf8')]));
    const expected = ['SKILL.md', 'references/cli-reference.md', 'examples/recipe.example.json'];
    assert(files.size === 3 && expected.every(file => files.has(`asoul-cut-cli/${file}`)),
      'ZIP 必须保留主说明、参考手册和配方示例，且不包含额外文件');
    const skill = files.get('asoul-cut-cli/SKILL.md');
    const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert(frontmatter && /^name: asoul-cut-cli$/m.test(frontmatter[1]), 'Skill frontmatter 缺失或名称无效');
    const meta = key => JSON.parse(frontmatter[1].match(new RegExp(`^  ${key}: (.+)$`, 'm'))?.[1]);
    assert(meta('version') === version && canonical(meta('cliPath')) === canonical(copy),
      'Skill metadata 的版本或路径不符（含反斜杠/引号的路径必须正确转义）');
    assert([...files.values()].every(text => !/__ASOUL_CUT_(?:VERSION|CLI_PATH)__/.test(text)),
      'ZIP 留有未替换的模板占位符');
    const links = [...skill.matchAll(/\[[^\]]+\]\((\.\/[^)]+)\)/g)].map(match => match[1].split('#')[0]);
    assert(links.length > 0 && links.every(link => files.has(path.posix.join('asoul-cut-cli', link))),
      'Skill 相对引用缺失或失效');
    JSON.parse(files.get('asoul-cut-cli/examples/recipe.example.json'));
    assert(fs.readdirSync(moved).length === 1, '移动测试目录混入了 CLI 以外的资源');
    return `版本 ${version}；空 PATH、无外置资源；${result.log}`;
  });
  test('同名 ZIP 不覆盖 / 失败清理临时文件', () => {
    assert(exported && fs.existsSync(exported), '成功导出前置未通过');
    const before = fs.readFileSync(exported);
    const result = run(['skill', 'export', '--output', exported, '--json']);
    assert(document(result, 1).error?.kind === 'IO_ERROR' &&
      fs.readFileSync(exported).equals(before) && !fs.readdirSync(suite).some(name => name.endsWith('.next')),
    `已有 ZIP 被覆盖或临时文件未清理；${result.log}`);
    return result.log;
  });
  test('父目录不存在', () => {
    const result = run(['skill', 'export', '--output', 'missing/skill.zip', '--json']);
    assert(document(result, 1).error?.kind === 'IO_ERROR' && !fs.existsSync(path.join(suite, 'missing')) &&
      !fs.readdirSync(suite).some(name => name.endsWith('.next')), `错误分类或目录行为不符；${result.log}`);
    return result.log;
  });
  test('人读导出 / 无 stderr', () => {
    const result = run(['skill', 'export', '--output=human.zip']);
    assert(result.status === 0 && result.stdout.includes('Skill 压缩包已导出') &&
      result.stdout.includes(version) && !result.stderr && fs.statSync(path.join(suite, 'human.zip')).size > 0,
    `人读输出或 ZIP 不符；${result.log}`);
    return result.log;
  });
  if (process.platform === 'darwin') {
    test('macOS 符号链接调用导出', () => {
      const link = path.join(suite, 'asoul-cut-cli');
      fs.symlinkSync(copy, link);
      const result = run(['skill', 'export', '--output', 'linked.zip', '--json'], link);
      assert(canonical(document(result, 0).cliPath) === canonical(copy), `入口未指向真实二进制；${result.log}`);
      return result.log;
    });
  }
  return results;
}

module.exports = { verify };
if (require.main === module) {
  try {
    const options = {};
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
      if (['--help', '-h'].includes(args[i])) {
        console.log('用法：pnpm verify:cli --phase skill --cli <CLI路径>\n只验证 skill 导出，不需登录、GUI 或 FFmpeg。\n独立脚本另支持 --out <报告目录> 和 --json。');
        process.exit(0);
      }
      if (args[i] === '--json') { options.json = true; continue; }
      const [token, ...inline] = args[i].split('=');
      const key = token === '-Cli' ? 'cli' : token.replace(/^--/, '');
      assert(['cli', 'out'].includes(key) && !options[key], `未知或重复参数：${token}`);
      const value = inline.length ? inline.join('=') : args[++i];
      assert(value && !value.startsWith('-'), `${token} 缺少取值`);
      options[key] = value;
    }
    assert(options.cli, '请通过 --cli 指定待测 CLI，避免误测 PATH 中的旧版本');
    const cli = path.resolve(options.cli);
    const directory = options.out ? path.resolve(options.out) :
      path.join(app, '.tmp/cli-verify', `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`);
    fs.mkdirSync(directory, { recursive: true });
    const results = verify({ cli, directory, onResult: item => {
      if (!options.json) console.log(`[${item.state}] ${item.case} ${item.detail}`);
    } });
    const exitCode = results.some(item => item.state === 'FAIL') ? 1 : 0;
    const report = { version: 1, phase: 'skill', cli, runDir: directory, realNetworkTests: false, exitCode, results };
    fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
    const cell = text => String(text).replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
    fs.writeFileSync(path.join(directory, 'report.md'), [
      '# CLI Skill 导出验证', '', `CLI：${cli}`, '',
      '| 用例 | 结果 | 证据 |', '| --- | --- | --- |',
      ...results.map(item => `| ${cell(item.case)} | ${item.state} | ${cell(item.detail)} |`), '',
    ].join('\n'));
    if (options.json) console.log(JSON.stringify(report));
    else console.log(`\n报告：${path.join(directory, 'report.md')}\n${results.length - results.filter(item => item.state === 'FAIL').length} 通过 / ${results.filter(item => item.state === 'FAIL').length} 失败`);
    process.exitCode = exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
