// 将相对 HEAD 的当前文件内容打包，ZIP 内路径相对仓库根；不修改 Git 索引。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const yazl = require('yazl');

const repoRoot = path.resolve(__dirname, '../..');
const archiveName = /^asoul-cut-changes-.*\.zip$/i;

function gitPaths(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).split('\0').filter(Boolean);
}

function collectChanges(root, output) {
  // --no-renames 把改名拆成旧路径删除和新路径新增，便于接收方同步。
  const tracked = gitPaths(root, [
    'diff', '--name-only', '--no-renames', '-z', 'HEAD', '--',
  ]);
  const untracked = gitPaths(root, [
    'ls-files', '--others', '--exclude-standard', '-z',
  ]);
  const files = [];
  const deleted = [];
  for (const name of [...new Set([...tracked, ...untracked])].sort()) {
    if (path.isAbsolute(name) || name.split('/').includes('..')) {
      throw new Error(`无效的仓库相对路径：${name}`);
    }
    const source = path.join(root, name);
    // 排除本次输出及根目录以前生成的改动包，避免 ZIP 层层嵌套。
    if (path.resolve(source) === output || archiveName.test(name)) continue;
    let stat;
    try {
      stat = fs.lstatSync(source);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      deleted.push(name);
      continue;
    }
    if (!stat.isFile()) {
      throw new Error(`改动包含非普通文件，无法用覆盖包同步：${name}`);
    }
    files.push({ name, source, mode: stat.mode, mtime: stat.mtime });
  }
  return { files, deleted };
}

async function archiveChanges(output, files) {
  const zip = new yazl.ZipFile();
  for (const file of files) {
    zip.addFile(file.source, file.name, { mode: file.mode, mtime: file.mtime });
  }
  // 先独占创建：同名文件存在时直接失败，不覆盖已有压缩包或源文件。
  const handle = await fs.promises.open(output, 'wx');
  const stream = handle.createWriteStream();
  const onError = (error) => zip.outputStream.destroy(error);
  zip.on('error', onError);
  try {
    const completed = pipeline(zip.outputStream, stream);
    zip.end();
    await completed;
  } catch (error) {
    await handle.close().catch(() => undefined);
    await fs.promises.unlink(output).catch(() => undefined);
    throw error;
  } finally {
    zip.removeListener('error', onError);
  }
}

async function main(argv = process.argv.slice(2)) {
  let dryRun = false;
  let output = path.join(
    repoRoot,
    `asoul-cut-changes-${new Date().toISOString().replace(/[-:.]/g, '')}.zip`
  );
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--output') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--output 后需要提供 ZIP 路径');
      }
      output = path.resolve(repoRoot, value);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        '用法：pnpm pack:changes [--dry-run] [--output 路径.zip]\n' +
        '包含：相对 HEAD 的当前改动文件（含暂存）和未忽略的新增文件。\n' +
        '  --dry-run    仅显示文件清单，不创建 ZIP\n' +
        '  --output     指定输出路径，相对路径以仓库根为基准\n' +
        '默认输出仓库根 asoul-cut-changes-<UTC时间>.zip；保留原目录结构。\n' +
        '删除/改名的旧路径只列出，解压覆盖不会删除它们；同名 ZIP 不覆盖。'
      );
      return;
    } else {
      throw new Error(`未知参数：${arg}；使用 --help 查看用法`);
    }
  }
  if (path.extname(output).toLowerCase() !== '.zip') {
    throw new Error('输出路径必须以 .zip 结尾');
  }
  const { files, deleted } = collectChanges(repoRoot, output);
  console.log(`当前改动文件：${files.length} 个`);
  for (const file of files) console.log(`  ${file.name}`);
  if (deleted.length) {
    console.log('以下路径已删除，接收方需手动删除（ZIP 不会同步删除）：');
    for (const name of deleted) console.log(`  ${name}`);
  }
  if (dryRun) return;
  if (!files.length) {
    console.log('没有可打包的文件，未创建 ZIP。');
    return;
  }
  await archiveChanges(output, files);
  console.log(`已生成：${output}`);
  console.log('解压到目标仓库根目录即可覆盖；仅包含本次列出的文件。');
}

module.exports = { collectChanges, archiveChanges };
if (require.main === module) {
  main().catch((error) => {
    console.error(`打包失败：${error.message}`);
    process.exitCode = 1;
  });
}
