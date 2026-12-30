// 原生主机出包：校验 vendor → 签嵌套 FFmpeg → 编译信任哈希 → app/绿色目录 → ZIP。
// 只写新工程 .tmp/package 与 release/artifacts；不修改 vendor 与其他工程入口。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { archive, hashFile, inspectArchive } = require('./archive.cjs');
const { sync: syncCargoVersion } = require('./sync-version.cjs');

const root = path.resolve(__dirname, '../../..');
const app = path.join(root, 'apps/desktop-tauri');
const mac = process.platform === 'darwin';
if (!mac && !(process.platform === 'win32' && process.arch === 'x64'))
  throw new Error('仅支持 macOS 或 Windows x64 原生主机构建');
const version = JSON.parse(
  fs.readFileSync(path.join(app, 'package.json'))
).version;
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('package.json version must be x.y.z');
// 本地默认仍构建 macOS universal，方便一条命令产出可分发包。
// CI 若按架构拆分构建，应显式传 ASOUL_TAURI_TARGET：
//   aarch64-apple-darwin / x86_64-apple-darwin
// 后续流水线再合并两个单架构产物，避免在单个 Mac job 里重复构建 1+1。
const target =
  process.env.ASOUL_TAURI_TARGET ||
  (mac ? 'universal-apple-darwin' : 'x86_64-pc-windows-msvc');
if (
  mac &&
  ![
    'universal-apple-darwin',
    'aarch64-apple-darwin',
    'x86_64-apple-darwin',
  ].includes(target)
) {
  throw new Error(`不支持的 macOS target：${target}`);
}
if (!mac && target !== 'x86_64-pc-windows-msvc') {
  throw new Error(`不支持的 Windows target：${target}`);
}
const macUniversal = mac && target === 'universal-apple-darwin';
const macArch = target === 'x86_64-apple-darwin' ? 'x64' : 'arm64';
const artifactKey =
  process.env.ASOUL_TAURI_ARTIFACT_KEY ||
  (mac ? (macUniversal ? 'darwin-universal' : `darwin-${macArch}`) : 'win-x64');
const triple = mac ? 'darwin-universal' : 'win32-x64';
const filename = mac ? 'ffmpeg' : 'ffmpeg.exe';
const stage = path.join(app, '.tmp/package');
const output = path.join(app, 'release/artifacts', artifactKey);
const stagedFfmpeg = path.join(stage, 'tools/ffmpeg', filename);
// skill 模板编译进共享内核，两端不再分发可见的模板目录。
function verifySkillExport(cliPath, destination) {
  fs.rmSync(destination, { force: true });
  const result = spawnSync(cliPath, ['skill', 'export', '--output', destination, '--json'], {
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error(`包内 CLI skill 导出失败：${result.stderr || result.stdout || result.error}`);
  const document = JSON.parse(result.stdout);
  if (document.version !== version || document.exitCode !== 0)
    throw new Error('包内 CLI skill 导出版本不一致');
  const entries = inspectArchive(destination);
  const expected = ['SKILL.md', 'references/cli-reference.md', 'examples/recipe.example.json']
    .map(file => `asoul-cut-cli/${file}`);
  if (entries.length !== expected.length || expected.some(name => !entries.some(entry => entry.name === name)))
    throw new Error('包内 CLI 导出的 skill 文件结构不完整');
}

function macCliBinaryPath(buildTarget) {
  return path.join(
    app,
    'src-tauri/target',
    buildTarget,
    'release/asoul-cut-cli'
  );
}

function buildMacCli(buildTarget, env) {
  const cargoManifest = path.join(app, 'src-tauri/Cargo.toml');
  run(
    'cargo',
    [
      'build',
      '--manifest-path',
      cargoManifest,
      '--release',
      '-p',
      'asoul-cut-cli',
      '--target',
      buildTarget,
    ],
    { env }
  );
}

function prepareMacCliForBundle(env) {
  const sourceTargets = macUniversal
    ? ['aarch64-apple-darwin', 'x86_64-apple-darwin']
    : [target];
  for (const sourceTarget of sourceTargets) {
    buildMacCli(sourceTarget, env);
  }
  const outputDir = path.join(app, 'src-tauri/target', target, 'release');
  fs.mkdirSync(outputDir, { recursive: true });
  const bundleCli = path.join(outputDir, 'asoul-cut-cli');
  if (macUniversal) {
    run('/usr/bin/lipo', [
      '-create',
      macCliBinaryPath('aarch64-apple-darwin'),
      macCliBinaryPath('x86_64-apple-darwin'),
      '-output',
      bundleCli,
    ]);
  } else if (macCliBinaryPath(target) !== bundleCli) {
    fs.copyFileSync(macCliBinaryPath(target), bundleCli);
  }
  fs.chmodSync(bundleCli, 0o755);
  run('/usr/bin/codesign', ['--force', '--sign', '-', bundleCli]);
}

const cli = path.join(app, 'node_modules/@tauri-apps/cli/tauri.js');
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: app,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${path.basename(command)} exited ${result.status}`);
};
const requireHash = (file, hash) => {
  if (hashFile(file) !== hash) throw new Error(`SHA256 mismatch: ${file}`);
};

async function main() {
  // package.json 是版本唯一来源；编译前保证 crate 版本与之一致，CI 检出忘提交也能出对版本。
  const versionSync = syncCargoVersion();
  console.log(
    versionSync.changed
      ? `Cargo.toml/Cargo.lock 已自动同步到 ${version}`
      : `版本一致（${version}）`
  );
  run(process.execPath, [
    path.join(app, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
  ]);
  // 固定构建暂存目录，无用户任务和登录数据。
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(stagedFfmpeg), { recursive: true });
  const vendor = path.join(root, 'vendor/ffmpeg', triple, filename);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(app, 'ffmpeg-manifest.json'))
  );
  requireHash(vendor, manifest[triple][filename]);
  fs.copyFileSync(vendor, stagedFfmpeg);
  if (mac) {
    fs.chmodSync(stagedFfmpeg, 0o755);
    run('/usr/bin/lipo', [stagedFfmpeg, '-verify_arch', 'arm64', 'x86_64']);
    run('/usr/bin/codesign', ['--force', '--sign', '-', stagedFfmpeg]);
    run('/usr/bin/codesign', ['--verify', '--strict', stagedFfmpeg]);
  }
  const ffmpegHash = hashFile(stagedFfmpeg);
  const config = path.join(stage, 'tauri.release.json');
  fs.writeFileSync(
    config,
    JSON.stringify({
      bundle: {
        resources: { [stagedFfmpeg]: `tools/ffmpeg/${filename}` },
        ...(mac ? { macOS: { signingIdentity: '-' } } : {}),
      },
    })
  );
  const env = { ...process.env, ASOUL_FFMPEG_SHA256: ffmpegHash };
  if (mac) {
    prepareMacCliForBundle(env);
  } else {
    buildMacCli(target, env);
  }
  // app 与 crate 版本均已在上方同步为 package.json 版本。
  run(
    process.execPath,
    [
      cli,
      'build',
      '--target',
      target,
      '--config',
      config,
      ...(mac ? ['--bundles', 'app'] : ['--no-bundle']),
    ],
    { env }
  );
  run(process.execPath, [path.join(__dirname, 'check.cjs')]);

  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const build = path.join(app, 'src-tauri/target', target, 'release');
  const base =
    process.env.ASOUL_TAURI_PACKAGE_BASE ||
    (mac
      ? macUniversal
        ? 'asoul-cut-mac-universal'
        : `asoul-cut-mac-${macArch}`
      : 'asoul-cut-windows-x64');
  let folder;
  if (mac) {
    // 只分发自包含 .app；CLI 内嵌 skill，命令行链接使用包内可执行文件。
    folder = path.join(output, base);
    fs.mkdirSync(folder, { recursive: true });
    const appBundle = path.join(folder, 'A-SOUL Cut.app');
    fs.cpSync(path.join(build, 'bundle/macos/A-SOUL Cut.app'), appBundle, {
      recursive: true,
    });
    // bin 名即 asoul-cut，Tauri 生成的 Info.plist/可执行文件天然一致，无需改名。
    run('/usr/bin/lipo', [
      path.join(appBundle, 'Contents/MacOS/asoul-cut'),
      '-verify_arch',
      ...(macUniversal
        ? ['arm64', 'x86_64']
        : [macArch === 'x64' ? 'x86_64' : 'arm64']),
    ]);
    requireHash(
      path.join(appBundle, 'Contents/Resources/tools/ffmpeg/ffmpeg'),
      ffmpegHash
    );
    fs.copyFileSync(path.join(build, 'asoul-cut-cli'), path.join(appBundle, 'Contents/MacOS/asoul-cut-cli'));
    fs.chmodSync(path.join(appBundle, 'Contents/MacOS/asoul-cut-cli'), 0o755);
    // Tauri 构建目录可能遗留旧版本资源，最终分发包不得含模板目录。
    fs.rmSync(path.join(appBundle, 'Contents/Resources/skills'), { recursive: true, force: true });
    // 只签最外层包，不 --deep 重签已编入哈希的 ffmpeg。
    run('/usr/bin/codesign', ['--force', '--sign', '-', appBundle]);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', appBundle]);
  } else {
    folder = path.join(output, base);
    fs.mkdirSync(path.join(folder, 'tools/ffmpeg'), { recursive: true });
    // cargo 主程序 bin 名即 asoul-cut，与绿色包内面向用户的命名一致。
    fs.copyFileSync(
      path.join(build, 'asoul-cut.exe'),
      path.join(folder, 'asoul-cut.exe')
    );
    // Independent native console CLI; does not link Tauri or require WebView2.
    fs.copyFileSync(
      path.join(build, 'asoul-cut-cli.exe'),
      path.join(folder, 'asoul-cut-cli.exe')
    );
    fs.copyFileSync(stagedFfmpeg, path.join(folder, 'tools/ffmpeg', filename));
    const webview = path.join(root, 'vendor/webview2/win32-x64');
    const webviewManifest = JSON.parse(
      fs.readFileSync(path.join(webview, 'MANIFEST.json'))
    );
    const bootstrapper = webviewManifest.files.find(
      (entry) => entry.path === 'MicrosoftEdgeWebview2Setup.exe'
    );
    if (!bootstrapper)
      throw new Error('WebView2 manifest missing bootstrapper');
    requireHash(path.join(webview, bootstrapper.path), bootstrapper.sha256);
    // 安装器归入 tools/webview2/，与 tools/ffmpeg/ 对称，保持产物根整洁。
    const webviewDir = path.join(folder, 'tools/webview2');
    fs.mkdirSync(webviewDir, { recursive: true });
    fs.copyFileSync(
      path.join(webview, bootstrapper.path),
      path.join(webviewDir, bootstrapper.path)
    );
    fs.writeFileSync(
      path.join(folder, '使用说明.txt'),
      [
        '\uFEFFA-SOUL Cut 使用说明',
        '',
        '1. 双击 asoul-cut.exe 启动应用。',
        '2. 若启动时提示缺少 WebView2 运行时，请运行 tools\\webview2\\MicrosoftEdgeWebview2Setup.exe 完成安装，安装后重新启动应用。',
        '3. 原生命令行入口为同目录 asoul-cut-cli.exe，不依赖 WebView2；运行 asoul-cut-cli.exe --help 查看用法。',
        '4. AI 技能说明可在应用高级设置中导出，或运行 asoul-cut-cli.exe skill export --output "asoul-cut-cli-skill.zip"；再按所用 AI 工具的方式导入。',
        '',
        'WebView2 运行时介绍：https://developer.microsoft.com/microsoft-edge/webview2/',
        '',
      ].join('\r\n')
    );
  }
  if (fs.existsSync(path.join(folder, 'skills')))
    throw new Error('分发目录不得包含 skill 模板文件夹');
  if (!mac)
    verifySkillExport(path.join(folder, 'asoul-cut-cli.exe'), path.join(stage, 'skill-export-windows.zip'));
  const zip = path.join(output, `${base}-${version}.zip`);
  const digest = await archive(folder, zip);
  const size = fs.statSync(zip).size;
  if (!mac && size > 60 * 1024 ** 2)
    throw new Error('Windows ZIP exceeds 60 MiB');
  fs.writeFileSync(
    path.join(output, 'SHA256SUMS.txt'),
    `${digest}  ${path.basename(zip)}\n`
  );
  fs.writeFileSync(
    path.join(output, 'build-info.json'),
    JSON.stringify(
      {
        version,
        channel: 'tauri',
        target,
        ffmpegSha256: ffmpegHash,
        zip: path.basename(zip),
        sha256: digest,
        bytes: size,
      },
      null,
      2
    ) + '\n'
  );
  if (mac) {
    const unpacked = path.join(stage, 'unpacked');
    run('/usr/bin/ditto', ['-x', '-k', zip, unpacked]);
    const unpackedApp = path.join(unpacked, base, 'A-SOUL Cut.app');
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', unpackedApp]);
    requireHash(
      path.join(unpackedApp, 'Contents/Resources/tools/ffmpeg/ffmpeg'),
      ffmpegHash
    );
    const siblings = fs.readdirSync(path.join(unpacked, base));
    if (siblings.length !== 1 || siblings[0] !== 'A-SOUL Cut.app')
      throw new Error('macOS 分发目录只允许包含 A-SOUL Cut.app');
    // 模拟用户只拖动 .app 到 Applications，包内 CLI 与资源必须仍可使用。
    const isolated = path.join(stage, 'isolated-app');
    fs.mkdirSync(isolated, { recursive: true });
    const movedApp = path.join(isolated, 'A-SOUL Cut.app');
    fs.renameSync(unpackedApp, movedApp);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', movedApp]);
    const movedCli = path.join(movedApp, 'Contents/MacOS/asoul-cut-cli');
    if (!(fs.statSync(movedCli).mode & 0o111))
      throw new Error('macOS 包内 CLI 缺少可执行权限位');
    if (fs.existsSync(path.join(movedApp, 'Contents/Resources/skills')))
      throw new Error('macOS 应用包不得包含外置 skill 模板');
    verifySkillExport(movedCli, path.join(isolated, 'skill-export.zip'));
    run(movedCli, ['--version']);
    const linkedCli = path.join(isolated, 'asoul-cut-cli');
    fs.symlinkSync(movedCli, linkedCli);
    run(linkedCli, ['--version']);
    requireHash(
      path.join(movedApp, 'Contents/Resources/tools/ffmpeg/ffmpeg'),
      ffmpegHash
    );
  }
  console.log(
    `Package verified: ${zip}\n${(size / 1024 ** 2).toFixed(
      2
    )} MiB; SHA256 ${digest}`
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
