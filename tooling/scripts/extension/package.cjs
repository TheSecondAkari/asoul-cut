// 插件发布打包：回读校验构建产物后生成 zip 与 SHA256SUMS.txt。
const fs = require('node:fs');
const path = require('node:path');
const { archive } = require('../tauri/archive.cjs');

const root = path.resolve(__dirname, '../../..');
const app = path.join(root, 'apps/extension');
const build = path.join(app, 'build/asoul-video-cut-v3');
const releaseDir = path.join(app, 'release');

async function main() {
  const version = JSON.parse(
    fs.readFileSync(path.join(app, 'package.json'), 'utf8')
  ).version;
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('apps/extension/package.json version 必须为 x.y.z');

  const manifestFile = path.join(build, 'manifest.json');
  if (!fs.existsSync(manifestFile))
    throw new Error('缺少插件构建产物，请先执行 pnpm build:extension');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (manifest.version !== version)
    throw new Error(
      `构建产物版本 ${manifest.version} 与 package.json 版本 ${version} 不一致，请重新构建`
    );

  fs.mkdirSync(releaseDir, { recursive: true });
  const filename = `asoul-cut-extension-v3-${version}.zip`;
  const target = path.join(releaseDir, filename);
  fs.rmSync(target, { force: true });
  const digest = await archive(build, target);
  const bytes = fs.statSync(target).size;
  const checksumFile = path.join(releaseDir, 'SHA256SUMS.txt');
  fs.writeFileSync(checksumFile, `${digest}  ${filename}\n`);
  console.log(`插件打包完成：${path.relative(root, target)}`);
  console.log(`SHA256：${digest}（${(bytes / 1024 / 1024).toFixed(2)} MB）`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
