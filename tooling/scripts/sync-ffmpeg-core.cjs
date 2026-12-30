const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');

const repoRoot = path.resolve(__dirname, '..', '..');
const extensionRoot = path.join(repoRoot, 'apps', 'extension');
const vendorDir = path.join(extensionRoot, 'public', 'vendor');
const requireFromExtension = createRequire(
  path.join(extensionRoot, 'package.json')
);

const sha256 = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function resolvePackageDir(name) {
  try {
    // 包的 exports 未暴露 package.json，改为解析入口（dist/umd/ffmpeg-core.js）再回到包根目录。
    const entry = requireFromExtension.resolve(name);
    return path.resolve(path.dirname(entry), '..', '..');
  } catch {
    console.error(
      `[sync-ffmpeg-core] 找不到依赖 ${name}，请先在仓库根执行 pnpm install。`
    );
    process.exit(1);
  }
}

const coreMtDir = resolvePackageDir('@ffmpeg/core-mt');
const coreDir = resolvePackageDir('@ffmpeg/core');

const files = [
  {
    from: path.join(coreMtDir, 'dist/esm/ffmpeg-core.js'),
    to: path.join(vendorDir, 'multi/ffmpeg-core.js'),
  },
  {
    from: path.join(coreMtDir, 'dist/esm/ffmpeg-core.wasm'),
    to: path.join(vendorDir, 'multi/ffmpeg-core.wasm'),
  },
  {
    from: path.join(coreMtDir, 'dist/esm/ffmpeg-core.worker.js'),
    to: path.join(vendorDir, 'multi/ffmpeg-core.worker.js'),
  },
  {
    from: path.join(coreDir, 'dist/esm/ffmpeg-core.js'),
    to: path.join(vendorDir, 'single/ffmpeg-core.js'),
  },
  {
    from: path.join(coreDir, 'dist/esm/ffmpeg-core.wasm'),
    to: path.join(vendorDir, 'single/ffmpeg-core.wasm'),
  },
];

function sameFile(a, b) {
  if (!fs.existsSync(b)) return false;
  if (fs.statSync(a).size !== fs.statSync(b).size) return false;
  return sha256(a) === sha256(b);
}

let updated = 0;
for (const { from, to } of files) {
  const label = path.relative(repoRoot, to);
  if (!fs.existsSync(from)) {
    console.error(`[sync-ffmpeg-core] 缺少依赖文件：${from}`);
    process.exit(1);
  }
  if (sameFile(from, to)) {
    console.log(`[sync-ffmpeg-core] 已是最新 ${label}`);
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  updated += 1;
  console.log(`[sync-ffmpeg-core] 已同步 ${label}`);
}

console.log(
  `[sync-ffmpeg-core] 完成：更新 ${updated} 个文件，其余 ${files.length - updated} 个已是最新。`
);
