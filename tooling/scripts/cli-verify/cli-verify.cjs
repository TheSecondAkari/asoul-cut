#!/usr/bin/env node
// CLI 分支回归入口：按平台分发；缺少脚本或不支持的平台显式失败，不静默跳过。
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
let command;
let argv;
const skillPhase = args.findIndex(arg => ['--phase', '-Phase'].includes(arg));
const skillInline = args.findIndex(arg => /^(?:--phase|-Phase)=skill$/.test(arg));
if (skillInline >= 0 || skillPhase >= 0 && args[skillPhase + 1] === 'skill') {
  const rest = [...args];
  rest.splice(skillInline >= 0 ? skillInline : skillPhase, skillInline >= 0 ? 1 : 2);
  command = process.execPath;
  argv = [path.join(__dirname, 'cli-verify-skill.cjs'), ...rest];
} else if (process.platform === 'win32') {
  command = 'pwsh';
  argv = [
    '-NoProfile',
    '-File',
    path.join(__dirname, 'cli-verify.ps1'),
    ...args,
  ];
} else if (process.platform === 'darwin') {
  const script = path.join(__dirname, 'cli-verify.sh');
  if (!fs.existsSync(script)) {
    console.error(
      '缺少 macOS 回归入口 tooling/scripts/cli-verify/cli-verify.sh，请核对仓库文件是否完整'
    );
    process.exit(2);
  }
  command = 'bash';
  argv = [script, ...args];
} else {
  console.error(`不支持的平台：${process.platform}`);
  process.exit(2);
}

const result = spawnSync(command, argv, { stdio: 'inherit' });
if (result.error) {
  console.error(`无法启动 ${command}：${result.error.message}`);
  process.exit(2);
}
process.exit(result.status ?? 1);
