const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..', '..');

const removeTargets = [
  'node_modules',
  '.turbo',
  '.vite',
  'apps/desktop-tauri/src-tauri/target',
  'apps/desktop-tauri/.tmp',
  'apps/desktop-tauri/release/artifacts',
];

const appsDir = path.join(root, 'apps');

if (fs.existsSync(appsDir)) {
  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const appPath = path.join('apps', entry.name);
    removeTargets.push(
      path.join(appPath, 'node_modules'),
      path.join(appPath, '.vite'),
      path.join(appPath, 'dist'),
      path.join(appPath, 'build'),
      path.join(appPath, 'coverage')
    );
  }
}

for (const target of removeTargets) {
  const absolutePath = path.join(root, target);
  fs.rmSync(absolutePath, { recursive: true, force: true });
  console.log(`removed ${target}`);
}

const pruneResult = spawnSync('pnpm', ['store', 'prune'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (pruneResult.status !== 0) {
  process.exit(pruneResult.status || 1);
}
