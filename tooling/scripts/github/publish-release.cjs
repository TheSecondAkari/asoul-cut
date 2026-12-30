// GitHub Release 发布：创建或更新主仓库 Release 并上传产物。
// --dry-run 完全离线校验参数与附件；真实发布需要 GITHUB_TOKEN（或 GH_TOKEN）
// 以及 GITHUB_REPOSITORY（Actions 自动提供，也可 --repo 指定）。
const fs = require('node:fs');
const path = require('node:path');

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');

function valueOf(flag, { required = false } = {}) {
  const index = argv.indexOf(flag);
  if (index < 0) {
    if (required) throw new Error(`缺少参数 ${flag}`);
    return undefined;
  }
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} 缺少值`);
  return value;
}

function collectAssets() {
  const assets = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--asset') continue;
    if (argv[i + 1] && !argv[i + 1].startsWith('--')) assets.push(argv[++i]);
    else throw new Error('--asset 缺少文件路径');
  }
  return assets;
}

const tag = valueOf('--tag', { required: true });
const title = valueOf('--title', { required: true });
const repo = valueOf('--repo') || process.env.GITHUB_REPOSITORY;
const notesFile = valueOf('--notes-file');
const bodyArg = valueOf('--body');
const assets = collectAssets();

let notesBody = '';
if (notesFile) {
  const notes = JSON.parse(fs.readFileSync(path.resolve(notesFile), 'utf8'));
  if (!Array.isArray(notes.releaseNotes))
    throw new Error(`${notesFile}: releaseNotes 必须为数组`);
  notesBody = notes.releaseNotes
    .map((line) => String(line).trim())
    .filter(Boolean)
    .map((line) => `- ${line}`)
    .join('\n');
  if (notes.releaseNotesUrl) {
    notesBody += `${notesBody ? '\n\n' : ''}更新说明：${notes.releaseNotesUrl}`;
  }
}
// 版本更新文案在前，固定说明（如安装步骤）在后。
const body = [notesBody, bodyArg ?? '']
  .map((part) => part.trim())
  .filter(Boolean)
  .join('\n\n');
if (!body) throw new Error('Release 说明不能为空');
if (!assets.length) throw new Error('至少需要一个 --asset');

const assetFiles = assets.map((file) => {
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile())
    throw new Error(`附件不存在：${file}`);
  if (!fs.statSync(resolved).size) throw new Error(`附件为空：${file}`);
  return { file: resolved, name: path.basename(resolved), bytes: fs.statSync(resolved).size };
});
const names = new Set();
for (const asset of assetFiles) {
  if (names.has(asset.name)) throw new Error(`附件重名：${asset.name}`);
  names.add(asset.name);
}

console.log(`${dryRun ? '[dry-run] ' : '[publish] '}GitHub Release ${tag}`);
console.log(`标题：${title}`);
console.log(`仓库：${repo || '(GITHUB_REPOSITORY 未设置)'}`);
console.log('附件：');
for (const asset of assetFiles)
  console.log(`  - ${asset.name} (${(asset.bytes / 1024 / 1024).toFixed(2)} MB)`);

async function main() {
  if (dryRun) return;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token?.trim())
    throw new Error('请通过环境变量 GITHUB_TOKEN（或 GH_TOKEN）提供令牌');
  if (!repo?.trim())
    throw new Error('请通过 --repo 或环境变量 GITHUB_REPOSITORY 指定仓库');

  const api = `https://api.github.com/repos/${repo}`;
  async function request(url, options = {}) {
    const { method = 'GET', payload, headers = {}, allow404 = false, timeout = 60000 } = options;
    const response = await fetch(url, {
      method,
      signal: AbortSignal.timeout(timeout),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'asoul-cut-release',
        ...headers,
      },
      ...(payload === undefined ? {} : { body: payload }),
    });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 300);
      } catch {
        // 读取响应失败时退化为仅状态码。
      }
      throw new Error(`GitHub ${method} failed: HTTP ${response.status}${detail ? ` ${detail}` : ''}`);
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  let release = await request(
    `${api}/releases/tags/${encodeURIComponent(tag)}`,
    { allow404: true }
  );
  if (!release) {
    release = await request(`${api}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ tag_name: tag, name: title, body, draft: false, prerelease: false }),
    });
    console.log(`已创建 Release ${tag}`);
  } else {
    release = await request(`${api}/releases/${release.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: title, body, draft: false, prerelease: false }),
    });
    console.log(`已更新 Release ${tag}`);
  }
  if (!Number.isSafeInteger(release?.id)) throw new Error('Release 响应缺少 id');

  const existingAssets = await request(`${api}/releases/${release.id}/assets?per_page=100`);
  const byName = new Map(
    (Array.isArray(existingAssets) ? existingAssets : []).map((asset) => [asset.name, asset])
  );
  for (const asset of assetFiles) {
    const existing = byName.get(asset.name);
    if (existing) {
      await request(`${api}/releases/assets/${existing.id}`, { method: 'DELETE' });
      console.log(`已移除旧附件 ${asset.name}`);
    }
    const uploadUrl =
      `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets` +
      `?name=${encodeURIComponent(asset.name)}`;
    const data = fs.readFileSync(asset.file);
    await request(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(data.length),
      },
      payload: data,
      timeout: 600000,
    });
    console.log(`已上传 ${asset.name}`);
  }
  console.log(`发布完成：https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
