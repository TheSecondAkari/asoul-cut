// 一键发版入口：校验版本与更新说明 → 打 annotated tag tauri-v<version> → 推送 origin。
// 推送后由 .github/workflows/release.yml 在双平台云主机构建并发布到 Gitee。
// --dry-run 只做全部本地校验并打印将要执行的命令，不打 tag、不联网推送。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  sync: syncCargoVersion,
  verify: verifyCargoVersion,
  cargoTomlPath,
  cargoLockPath,
} = require('./sync-version.cjs');

const root = path.resolve(__dirname, '../../..');
const app = path.join(root, 'apps/desktop-tauri');
const dryRun = process.argv.includes('--dry-run');

function git(args, options = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} exited ${result.status}${
        options.capture ? `\n${result.stderr.trim()}` : ''
      }`
    );
  }
  return options.capture ? result.stdout.trim() : '';
}

const version = JSON.parse(
  fs.readFileSync(path.join(app, 'package.json'), 'utf8')
).version;
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('apps/desktop-tauri/package.json version 必须为 x.y.z');

const notesPath = path.join(app, 'release_notes.json');
const notes = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
if (!Array.isArray(notes.releaseNotes) || notes.releaseNotes.length === 0)
  throw new Error('release_notes.json 缺少非空 releaseNotes');
if (notes.releaseNotes.some((line) => String(line).includes('发版前替换')))
  throw new Error('release_notes.json 仍是占位内容，请先填写真实更新说明');

// 版本门禁：package.json 是唯一手工来源，tag 必须打在四个版本文件一致且均已提交的代码上。
const toRepoPath = (file) =>
  path.relative(root, file).split(path.sep).join('/');
if (dryRun) {
  // 预演只读：有漂移直接非零退出，不修改文件。
  verifyCargoVersion();
  console.log(`版本一致性校验通过（${version}）`);
} else {
  const result = syncCargoVersion();
  if (result.changed)
    throw new Error(
      `Cargo.toml/Cargo.lock 已自动同步到 ${version}，请将 package.json、release_notes.json、` +
        'Cargo.toml、Cargo.lock 一并提交（建议先推送分支）后重新执行发版'
    );
  const versionFiles = [
    path.join(app, 'package.json'),
    notesPath,
    cargoTomlPath,
    cargoLockPath,
  ].map(toRepoPath);
  const dirty = git(['status', '--porcelain', '--', ...versionFiles], {
    capture: true,
  });
  if (dirty)
    throw new Error(
      `发版相关文件存在未提交改动，请提交（建议先推送分支）后再发版：\n${dirty}`
    );
}

const tag = `tauri-v${version}`;

// 本地或远端已存在同名 tag 时中止，避免重复触发发布流水线。
const localTags = git(['tag', '--list', tag], { capture: true });
if (localTags) throw new Error(`本地已存在 tag ${tag}`);
const remoteTags = git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], {
  capture: true,
});
if (remoteTags) throw new Error(`origin 已存在 tag ${tag}，禁止重复发布`);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true });
const head = git(['rev-parse', '--short', 'HEAD'], { capture: true });
console.log(
  `将在分支 ${branch}（${head}）上发布 ${tag}\n更新说明：\n${notes.releaseNotes
    .map((line) => `  - ${line}`)
    .join('\n')}`
);

if (dryRun) {
  console.log(
    `[dry-run] 将执行：git tag -a ${tag} -m "release: ${tag}" && git push origin ${tag}`
  );
  process.exit(0);
}

git(['tag', '-a', tag, '-m', `release: ${tag}`]);
try {
  git(['push', 'origin', tag]);
} catch (error) {
  console.error(
    `tag 已在本地创建但推送失败：${error.message}\n` +
      `排除网络/权限问题后执行：git push origin ${tag}；取消本地 tag：git tag -d ${tag}`
  );
  process.exitCode = 1;
  process.exit(1);
}
console.log(
  `${tag} 已推送，GitHub Actions 将自动构建双平台并发布；\n` +
    '进度见 https://github.com/TheSecondAkari/asoul-cut/actions'
);
