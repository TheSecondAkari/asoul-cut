const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  extensionRoot: app,
  extensionOutput: output,
} = require('../../../apps/extension/utils/paths');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const source = readJson(path.join(app, 'src/manifest/v3/manifest.json'));
const metadata = readJson(path.join(app, 'package.json'));
const manifest = readJson(path.join(output, 'manifest.json'));
const digest = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest, {
  description: metadata.description,
  version: metadata.version,
  ...source,
});
assert(!manifest.permissions.includes('downloads'));
assert(
  manifest.content_scripts.some((script) =>
    script.js.includes('contentScript.bundle.js')
  )
);

const referenced = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  ...Object.values(
    typeof manifest.action.default_icon === 'string'
      ? { default: manifest.action.default_icon }
      : manifest.action.default_icon || {}
  ),
  manifest.options_page || manifest.options_ui?.page,
  ...Object.values(manifest.icons || {}),
  ...manifest.content_scripts.flatMap((script) => [
    ...(script.js || []),
    ...(script.css || []),
  ]),
].filter(Boolean);

for (const file of referenced) {
  assert(
    fs.existsSync(path.join(output, file)),
    `Missing manifest resource: ${file}`
  );
}

// ffmpeg-core 由 postinstall 从 npm 依赖同步，缺失时给出明确修复命令。
for (const file of [
  'public/vendor/multi/ffmpeg-core.js',
  'public/vendor/multi/ffmpeg-core.wasm',
  'public/vendor/multi/ffmpeg-core.worker.js',
  'public/vendor/single/ffmpeg-core.js',
  'public/vendor/single/ffmpeg-core.wasm',
  'public/vendor/worker.js',
]) {
  assert(
    fs.existsSync(path.join(output, file)),
    `Missing ffmpeg asset: ${file}，请先在仓库根执行 pnpm sync:ffmpeg-core`
  );
}

// Terser also processes copied JS; binary and data assets must stay byte-identical.
function checkCopy(sourceDir, destinationDir) {
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const input = path.join(sourceDir, entry.name);
    const target = path.join(destinationDir, entry.name);
    if (entry.isDirectory()) {
      checkCopy(input, target);
    } else if (entry.name.endsWith('.js')) {
      assert(fs.statSync(target).size > 0, `Empty copied script: ${target}`);
    } else {
      assert.equal(
        digest(target),
        digest(input),
        `Changed copied resource: ${input}`
      );
    }
  }
}

checkCopy(path.join(app, 'public'), path.join(output, 'public'));
console.log(
  'Extension checks passed: MV3 manifest, entry assets and copied resources.'
);
