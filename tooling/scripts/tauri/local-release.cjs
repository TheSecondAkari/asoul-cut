// 本地兜底发布：CI 双平台构建成功、但 publish 从海外 runner 上传 Gitee 超时时，
// 在 GitHub Actions 页面手动下载两个 artifact 包，由本机完成解压、校验与发布。
// 只接收本地下载包路径，不联网下载；令牌优先取环境变量 ASOUL_GITEE_TOKEN，
// 未设置时回退读取仓库根 .env（本文件由 gitignore 排除，CI 不走这条路径）。
// 解压目录固定为 release/artifacts/<key>，与 CI 下载后的布局一致。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { hashFile } = require('./archive.cjs');

const repoRoot = path.resolve(__dirname, '../../..');
const app = path.join(repoRoot, 'apps/desktop-tauri');
const artifactsRoot = path.join(app, 'release/artifacts');
const dryRun = process.argv.includes('--dry-run');

const version = JSON.parse(
  fs.readFileSync(path.join(app, 'package.json'), 'utf8')
).version;
const tag = `tauri-v${version}`;
const repo = 'TheSecondAkari/asoul-cut-desktop-info';
const api = `https://gitee.com/api/v5/repos/${repo}`;

const plans = [
  {
    key: 'win-x64',
    base: 'asoul-cut-windows-x64',
    target: 'x86_64-pc-windows-msvc',
    flag: '--win',
    defaultZip: 'tauri-win-x64.zip',
  },
  {
    key: 'darwin-universal',
    base: 'asoul-cut-mac-universal',
    target: 'universal-apple-darwin',
    flag: '--mac',
    defaultZip: 'tauri-darwin-universal.zip',
  },
].map((plan) => {
  const index = process.argv.indexOf(plan.flag);
  if (index >= 0 && !process.argv[index + 1])
    throw new Error(`${plan.flag} requires zip path`);
  return {
    ...plan,
    source:
      index >= 0
        ? path.resolve(process.argv[index + 1])
        : path.join(repoRoot, plan.defaultZip),
    directory: path.join(artifactsRoot, plan.key),
  };
});

function extract(source, destination) {
  if (!fs.existsSync(source))
    throw new Error(`找不到下载包：${source}（可用 --win/--mac 指定路径）`);
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  let result;
  if (process.platform === 'win32') {
    const quote = (value) => `'${value.replace(/'/g, "''")}'`;
    result = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath ${quote(source)} -DestinationPath ${quote(
          destination
        )} -Force`,
      ],
      { stdio: 'inherit' }
    );
  } else if (process.platform === 'darwin') {
    result = spawnSync('ditto', ['-x', '-k', source, destination], {
      stdio: 'inherit',
    });
  } else {
    throw new Error('本脚本仅支持 Windows / macOS 本地解压');
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`解压失败：${source}`);
}

function verify(plan) {
  const filename = `${plan.base}-${version}.zip`;
  const expected = [filename, 'SHA256SUMS.txt', 'build-info.json'];
  const files = fs
    .readdirSync(plan.directory)
    .filter((name) =>
      fs.statSync(path.join(plan.directory, name)).isFile()
    );
  const unexpected = files.filter((name) => !expected.includes(name));
  if (unexpected.length)
    throw new Error(
      `${plan.key}: 解压目录出现非预期文件（${unexpected.join(
        ', '
      )}），请确认下载的是 ${plan.key} 的 artifact`
    );
  if (!files.includes(filename))
    throw new Error(
      `${plan.key}: 缺少 ${filename}，当前包可能与 package.json 的 ${version} 不是同一版本`
    );

  const file = path.join(plan.directory, filename);
  const info = JSON.parse(
    fs.readFileSync(path.join(plan.directory, 'build-info.json'), 'utf8')
  );
  const digest = hashFile(file);
  if (
    info.version !== version ||
    info.channel !== 'tauri' ||
    info.target !== plan.target ||
    info.zip !== filename ||
    info.sha256 !== digest ||
    info.bytes !== fs.statSync(file).size
  )
    throw new Error(`${plan.key}: build-info.json 与发布包不一致`);
  const sums = fs.readFileSync(
    path.join(plan.directory, 'SHA256SUMS.txt'),
    'utf8'
  );
  if (!sums.split(/\r?\n/).includes(`${digest}  ${filename}`))
    throw new Error(`${plan.key}: SHA256SUMS.txt 与发布包不一致`);

  console.log(
    `[ok] ${plan.key}: ${filename} (${info.bytes} bytes, ${digest.slice(0, 12)}…)`
  );
}

for (const plan of plans) {
  extract(plan.source, plan.directory);
  verify(plan);
}

// 令牌来源：真实环境变量优先；缺失时读取仓库根 .env 的 ASOUL_GITEE_TOKEN=… 行。
function loadDotenvToken() {
  if (process.env.ASOUL_GITEE_TOKEN?.trim()) return;
  const file = path.join(repoRoot, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/
    );
    if (!match || match[1] !== 'ASOUL_GITEE_TOKEN') continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    if (!value.trim()) continue;
    process.env.ASOUL_GITEE_TOKEN = value.trim();
    console.log('已从 .env 读取 ASOUL_GITEE_TOKEN');
    return;
  }
}

loadDotenvToken();

function runRelease(args) {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'release.cjs'), ...args],
    { stdio: 'inherit' }
  );
  if (result.error) throw result.error;
  return result.status === 0;
}

if (!runRelease(['--dry-run'])) {
  console.error('双平台离线门禁未通过，已中止，未上传任何内容');
  process.exitCode = 1;
  process.exit(1);
}

if (dryRun) {
  console.log('[dry-run] 解压与离线门禁通过，未执行发布');
  process.exit(0);
}

if (!process.env.ASOUL_GITEE_TOKEN?.trim()) {
  console.error(
    '缺少 ASOUL_GITEE_TOKEN：请在仓库根 .env 写入 `ASOUL_GITEE_TOKEN=…`，' +
      '或在同一终端设置 $env:ASOUL_GITEE_TOKEN'
  );
  process.exitCode = 1;
  process.exit(1);
}

// --replace 显式删除当前版本 tag 下已存在的 Release（含残留附件）后全新发布，
// tag 本身保留；不加时沿用 release.cjs 的"缺少附件即拒绝"门禁，避免误删。
const replaceRelease = process.argv.includes('--replace');

async function deleteReleaseForTag() {
  const auth = `?access_token=${encodeURIComponent(
    process.env.ASOUL_GITEE_TOKEN.trim()
  )}`;
  const response = await fetch(`${api}/releases/tags/${tag}${auth}`, {
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status === 404) {
    console.log(`[replace] ${tag} 暂无 Release，直接新建`);
    return;
  }
  if (!response.ok)
    throw new Error(`读取 ${tag} Release 失败：HTTP ${response.status}`);
  const release = await response.json();
  const count = Array.isArray(release.assets) ? release.assets.length : 0;
  console.log(
    `[replace] 删除已有 Release「${release.name}」（${count} 个附件，tag 保留）`
  );
  const removed = await fetch(`${api}/releases/${release.id}${auth}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(120_000),
  });
  if (!removed.ok)
    throw new Error(`删除 Release 失败：HTTP ${removed.status}`);
}

async function publish() {
  if (replaceRelease) await deleteReleaseForTag();
  console.log('开始发布到 Gitee…');
  if (runRelease([])) return;
  throw new Error(
    '发布失败：先看 Gitee Release 是否已建成、附件是否齐全；' +
      '残缺 Release 可加 --replace 自动清理后重发（tag 保留）'
  );
}

publish().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
