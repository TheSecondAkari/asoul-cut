// 版本同步：apps/desktop-tauri/package.json 是应用版本唯一手工来源。
// sync 把版本写入 Cargo.toml 的 [package] 表与 Cargo.lock 本 crate 条目；
// verify 只读校验三者一致，供 check 门禁与 tag-release 使用。
// 只改 [package] 表的 version，绝不触碰 [dependencies] 等表的依赖版本。
const fs = require('node:fs');
const path = require('node:path');

const app = path.resolve(__dirname, '../../../apps/desktop-tauri');
const packageJsonPath = path.join(app, 'package.json');
const cargoTomlPath = path.join(app, 'src-tauri/Cargo.toml');
const cargoLockPath = path.join(app, 'src-tauri/Cargo.lock');
const cliTomlPath = path.join(app, 'src-tauri/cli/Cargo.toml');
const crateName = 'asoul-cut';
const semver = /^\d+\.\d+\.\d+$/;

function packageVersion() {
  const version = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')).version;
  if (typeof version !== 'string' || !semver.test(version))
    throw new Error('apps/desktop-tauri/package.json version 必须为 x.y.z');
  return version;
}

// 读取 Cargo.toml [package] 表内首个 version 字段；其他表的 version 是依赖版本。
function readCargoTomlVersion(text) {
  const lines = text.split(/\r?\n/);
  let inPackageTable = false;
  for (const line of lines) {
    const header = line.match(/^\s*\[(.+)]\s*$/);
    if (header) {
      inPackageTable = header[1].trim() === 'package';
      continue;
    }
    if (inPackageTable) {
      const match = line.match(/^\s*version\s*=\s*"([^"]+)"\s*$/);
      if (match) return match[1];
    }
  }
  throw new Error('Cargo.toml [package] 缺少 version 字段');
}

function writeCargoTomlVersion(text, version) {
  const lines = text.split(/\r?\n/);
  let inPackageTable = false;
  let replaced = false;
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index].match(/^\s*\[(.+)]\s*$/);
    if (header) {
      inPackageTable = header[1].trim() === 'package';
      continue;
    }
    if (inPackageTable && /^\s*version\s*=\s*"[^"]+"\s*$/.test(lines[index])) {
      lines[index] = lines[index].replace(/"[^"]+"/, `"${version}"`);
      replaced = true;
      break;
    }
  }
  if (!replaced) throw new Error('Cargo.toml [package] 缺少 version 字段');
  // 原文件为 CRLF 时保留行尾，避免无关的全文件行尾 diff。
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

function readCargoLockVersion(text, name = crateName) {
  const match = text.match(
    new RegExp(`name = "${name}"\\s*\\nversion = "([^"]+)"`)
  );
  if (!match) throw new Error(`Cargo.lock 缺少 ${crateName} 条目`);
  return match[1];
}

function writeCargoLockVersion(text, version, name = crateName) {
  const pattern = new RegExp(
    `(name = "${name}"\\s*\\nversion = ")[^"]+(")`
  );
  if (!pattern.test(text)) throw new Error(`Cargo.lock 缺少 ${crateName} 条目`);
  return text.replace(pattern, `$1${version}$2`);
}

function readVersions() {
  return {
    pkg: packageVersion(),
    cargo: readCargoTomlVersion(fs.readFileSync(cargoTomlPath, 'utf8')),
    lock: readCargoLockVersion(fs.readFileSync(cargoLockPath, 'utf8')),
    cli: readCargoTomlVersion(fs.readFileSync(cliTomlPath, 'utf8')),
    cliLock: readCargoLockVersion(fs.readFileSync(cargoLockPath, 'utf8'), 'asoul-cut-cli'),
  };
}

// 同步 Cargo.toml/Cargo.lock 到 package.json 版本；返回是否有改动。
function sync() {
  const target = packageVersion();
  let cargoText = fs.readFileSync(cargoTomlPath, 'utf8');
  let lockText = fs.readFileSync(cargoLockPath, 'utf8');
  const cargoVersion = readCargoTomlVersion(cargoText);
  const lockVersion = readCargoLockVersion(lockText);
  let changed = false;
  const cliText = fs.readFileSync(cliTomlPath, 'utf8');
  if (readCargoTomlVersion(cliText) !== target) {
    fs.writeFileSync(cliTomlPath, writeCargoTomlVersion(cliText, target));
    changed = true;
  }
  if (readCargoLockVersion(lockText, 'asoul-cut-cli') !== target) {
    lockText = writeCargoLockVersion(lockText, target, 'asoul-cut-cli');
    fs.writeFileSync(cargoLockPath, lockText);
    changed = true;
  }
  if (cargoVersion !== target) {
    cargoText = writeCargoTomlVersion(cargoText, target);
    fs.writeFileSync(cargoTomlPath, cargoText);
    changed = true;
  }
  if (lockVersion !== target) {
    lockText = writeCargoLockVersion(lockText, target);
    fs.writeFileSync(cargoLockPath, lockText);
    changed = true;
  }
  return { version: target, changed };
}

// 只读校验；不一致或文件异常时非零退出，供门禁与发版脚本调用。
function verify() {
  const versions = readVersions();
  if ([versions.cargo, versions.lock, versions.cli, versions.cliLock].some(v => v !== versions.pkg)) {
    console.error(
      `版本不一致：package.json=${versions.pkg}，Cargo.toml=${versions.cargo}，Cargo.lock=${versions.lock}\n` +
        'package.json 是唯一手工来源；运行 pnpm --filter asoul-cut-desktop run sync-version 同步后提交。'
    );
    process.exit(1);
  }
  return versions;
}

module.exports = {
  app,
  crateName,
  cargoTomlPath,
  cargoLockPath,
  packageVersion,
  readVersions,
  sync,
  verify,
};

if (require.main === module) {
  const mode = process.argv[2] || 'verify';
  if (mode === 'sync') {
    const result = sync();
    console.log(
      result.changed
        ? `Cargo.toml/Cargo.lock 已同步到 ${result.version}`
        : `版本已一致（${result.version}），无需同步`
    );
  } else if (mode === 'verify') {
    const versions = verify();
    console.log(`版本一致：${versions.pkg}`);
  } else {
    console.error('用法：node sync-version.cjs [sync|verify]');
    process.exit(1);
  }
}
