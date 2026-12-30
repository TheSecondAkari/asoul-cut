// 插件一键发版：校验版本与 Git 状态 → 打 annotated tag extension-v<version> → 推送 origin。
// 推送后由 .github/workflows/release-extension.yml 构建、打包并发布到 GitHub Release。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const app = path.join(root, 'apps/extension');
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
  throw new Error('apps/extension/package.json version 必须为 x.y.z');

const packageFile = path.relative(root, path.join(app, 'package.json')).split(path.sep).join('/');
const dirty = git(['status', '--porcelain', '--', packageFile], { capture: true });
if (dirty)
  throw new Error(
    `apps/extension/package.json 存在未提交改动，请提交（建议先推送分支）后再发版：\n${dirty}`
  );

const tag = `extension-v${version}`;
const localTags = git(['tag', '--list', tag], { capture: true });
if (localTags) throw new Error(`本地已存在 tag ${tag}`);
const remoteTags = git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], {
  capture: true,
});
if (remoteTags) throw new Error(`origin 已存在 tag ${tag}，禁止重复发布`);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true });
const head = git(['rev-parse', '--short', 'HEAD'], { capture: true });
console.log(`将在分支 ${branch}（${head}）上发布插件 ${tag}`);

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
  `${tag} 已推送，GitHub Actions 将自动构建并发布插件；\n` +
    '进度见 https://github.com/TheSecondAkari/asoul-cut/actions'
);
