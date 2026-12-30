// 独立 Tauri 发布：双原生主机构建产物汇集后，上传附件并最后切换独立清单。
// --dry-run 完全离线且无需 Git/凭据；--platform 只用于当前平台的局部 dry-run。
// 实际发布仅由操作者显式执行（本机或 GitHub Actions 的 tag 流水线）；只写
// update-tauri.json 与 tauri-v* tag，与其他发布渠道无交集。
// 幂等恢复：若同一次流水线运行内 publish 中断（Release 已建/附件已传，
// 清单未写成），用 Re-run failed jobs 重跑 publish：脚本会下载远端附件逐一
// 比对 SHA256，与本次产物字节一致才跳过上传、只补清单。Rust 构建不可字节
// 复现，跨运行重新构建的包哈希不同——此时拒绝恢复，需删除残缺 Release 后
// 用新 tag 运行全新发布，杜绝清单哈希与实际附件不符。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashFile, inspectArchive } = require('./archive.cjs');
const root = path.resolve(__dirname, '../../../apps/desktop-tauri');
const dryRun = process.argv.includes('--dry-run');
const platformIndex = process.argv.indexOf('--platform');
const platform = platformIndex < 0 ? null : process.argv[platformIndex + 1];
if (
  platformIndex >= 0 &&
  (!dryRun || !['win-x64', 'darwin-universal'].includes(platform))
)
  throw new Error('--platform win-x64|darwin-universal 仅允许局部 --dry-run');
const artifactsIndex = process.argv.indexOf('--artifacts');
if (artifactsIndex >= 0 && !process.argv[artifactsIndex + 1])
  throw new Error('--artifacts requires directory');
const artifactsRoot =
  artifactsIndex < 0
    ? path.join(root, 'release/artifacts')
    : path.resolve(process.argv[artifactsIndex + 1]);
const version = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'))
).version;
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('Invalid package version');
const notes = JSON.parse(
  fs.readFileSync(path.join(root, 'release_notes.json'))
);
if (!Array.isArray(notes.releaseNotes) || !notes.releaseNotes.length)
  throw new Error('Missing release notes');
const tag = `tauri-v${version}`;
const repo = 'TheSecondAkari/asoul-cut-desktop-info';
const api = `https://gitee.com/api/v5/repos/${repo}`;
const page = `https://gitee.com/${repo}/releases`;
const plans = [
  {
    key: 'win-x64',
    base: 'asoul-cut-windows-x64',
    target: 'x86_64-pc-windows-msvc',
  },
  {
    key: 'darwin-universal',
    base: 'asoul-cut-mac-universal',
    target: 'universal-apple-darwin',
  },
]
  .filter((item) => !platform || platform === item.key)
  .map((item) => {
    const directory = path.join(artifactsRoot, item.key);
    const filename = `${item.base}-${version}.zip`;
    const file = path.join(directory, filename);
    const info = JSON.parse(
      fs.readFileSync(path.join(directory, 'build-info.json'))
    );
    const digest = hashFile(file);
    if (
      info.version !== version ||
      info.channel !== 'tauri' ||
      info.target !== item.target ||
      info.zip !== filename ||
      info.sha256 !== digest ||
      info.bytes !== fs.statSync(file).size
    )
      throw new Error(`${item.key}: build metadata mismatch`);
    const sums = fs.readFileSync(
      path.join(directory, 'SHA256SUMS.txt'),
      'utf8'
    );
    if (!sums.split(/\r?\n/).includes(`${digest}  ${filename}`))
      throw new Error('SHA256SUMS mismatch');
    const entries = inspectArchive(file);
    const prefix =
      item.key === 'win-x64'
        ? item.base
        : `${item.base}/A-SOUL Cut.app/Contents`;
    const ffmpeg = entries.find(
      (entry) =>
        entry.name ===
        `${prefix}/${
          item.key === 'win-x64' ? '' : 'Resources/'
        }tools/ffmpeg/ffmpeg${item.key === 'win-x64' ? '.exe' : ''}`
    );
    if (!ffmpeg || ffmpeg.hash !== info.ffmpegSha256 || !(ffmpeg.mode & 0o111))
      throw new Error('FFmpeg mismatch');
    const binary =
      item.key === 'win-x64'
        ? `${prefix}/asoul-cut.exe`
        : `${prefix}/MacOS/asoul-cut`;
    if (!entries.some((entry) => entry.name === binary && entry.mode & 0o111))
      throw new Error('Missing app executable');
    if (
      item.key === 'win-x64' &&
      (info.bytes > 60 * 1024 ** 2 ||
        !entries.some(
          (entry) =>
            entry.name ===
            `${prefix}/tools/webview2/MicrosoftEdgeWebview2Setup.exe`
        ))
    )
      throw new Error('Windows package gate failed');
    return {
      ...item,
      file,
      filename,
      digest,
      url: `${page}/download/${tag}/${filename}`,
    };
  });
const manifest = {
  channel: 'tauri',
  version,
  mandatory: notes.mandatory === true,
  // 面向国内用户展示，统一取北京时间（UTC+8）日期，避免凌晨发版显示成前一天。
  publishedAt: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
  releaseNotes: notes.releaseNotes,
  releaseNotesUrl: notes.releaseNotesUrl,
  downloads: Object.fromEntries(plans.map((item) => [item.key, item.url])),
  sha256: Object.fromEntries(plans.map((item) => [item.key, item.digest])),
};
console.log(
  `${dryRun ? '[dry-run]' : '[publish]'} ${tag}${
    platform ? ` (仅 ${platform}，不代表双平台发布门禁通过)` : ''
  }`
);
console.log(JSON.stringify(manifest, null, 2));

async function main() {
  if (dryRun) return;
  const token = process.env.ASOUL_GITEE_TOKEN;
  if (!token?.trim())
    throw new Error('请通过环境变量 ASOUL_GITEE_TOKEN 提供令牌');
  // 不打印 URL/query/body/error cause，避免第三方错误包含令牌。
  async function request(endpoint, method = 'GET', body, allow404 = false) {
    const url = new URL(`${api}/${endpoint}`);
    if (method === 'GET') url.searchParams.set('access_token', token);
    const response = await fetch(url, {
      method,
      signal: AbortSignal.timeout(120000),
      ...(method === 'GET'
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, access_token: token }),
          }),
    });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) {
      // Gitee 错误体为 {"message": ...}，不回显请求头/请求体中的令牌，截断后打印。
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 300);
      } catch {
        // 读取响应体失败时退化为仅状态码。
      }
      throw new Error(
        `Gitee ${method} failed: HTTP ${response.status}${
          detail ? ` ${detail}` : ''
        }`
      );
    }
    return response.json();
  }
  const existing = await request(
    `releases/tags/${tag}`,
    'GET',
    undefined,
    true
  );
  // Gitee 对不存在的文件路径返回 200 + []（按空目录列举）而非 404；
  // 空数组在 JS 中为 truthy，只有带 sha 的文件对象才代表清单已存在。
  const fetchManifestFile = () =>
    request('contents/update-tauri.json?ref=master', 'GET', undefined, true);
  const asManifestFile = (value) =>
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.sha === 'string'
      ? value
      : null;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // 核实远端清单内容是否已等于本次目标（失败的请求可能实际已生效）。
  async function remoteManifestMatches() {
    const current = asManifestFile(await fetchManifestFile());
    if (!current || typeof current.content !== 'string') return false;
    try {
      const decoded = Buffer.from(
        current.content.replace(/\s/g, ''),
        'base64'
      ).toString('utf8');
      return JSON.stringify(JSON.parse(decoded)) === JSON.stringify(manifest);
    } catch {
      return false;
    }
  }
  // GitHub runner 到 Gitee 的连接偶发重置（实测出现过 TypeError）；
  // 对清单写入做 3 次退避重试，每次重取 sha，成功失败均先核实远端实际内容。
  async function writeManifest() {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const prior = asManifestFile(await fetchManifestFile());
      try {
        await request('contents/update-tauri.json', prior ? 'PUT' : 'POST', {
          message: `release: ${tag}`,
          branch: 'master',
          ...(prior ? { sha: prior.sha } : {}),
          content: Buffer.from(
            JSON.stringify(manifest, null, 2) + '\n'
          ).toString('base64'),
        });
        return;
      } catch (error) {
        if (await remoteManifestMatches()) {
          console.log('清单内容已与目标一致（上次请求实际已生效），跳过重试');
          return;
        }
        const retryable =
          error instanceof TypeError || /HTTP (429|5\d\d)/.test(error.message);
        if (attempt === 3 || !retryable) throw error;
        console.log(
          `清单写入失败（${error.message}），${
            3 * attempt
          } 秒后第 ${attempt} 次重试…`
        );
        await sleep(3000 * attempt);
      }
    }
  }
  let release;
  if (existing) {
    // 恢复同一次运行内中断的发布：双附件齐全且与本次产物字节一致才允许只补清单。
    if (!Number.isSafeInteger(existing.id))
      throw new Error('Existing release missing id');
    const byName = new Map(
      Array.isArray(existing.assets)
        ? existing.assets.map((asset) => [asset.name, asset])
        : []
    );
    for (const item of plans) {
      const asset = byName.get(item.filename);
      if (!asset?.browser_download_url)
        throw new Error(
          `同名 Release ${tag} 已存在但缺少附件 ${item.filename}；请删除该残缺 Release 后全新重发`
        );
      const response = await fetch(asset.browser_download_url, {
        signal: AbortSignal.timeout(300000),
      });
      if (!response.ok)
        throw new Error(
          `无法下载远端附件 ${item.filename}（HTTP ${response.status}），无法核对一致性`
        );
      const remoteDigest = crypto
        .createHash('sha256')
        .update(Buffer.from(await response.arrayBuffer()))
        .digest('hex');
      if (remoteDigest !== item.digest)
        throw new Error(
          `远端附件 ${item.filename} 与本次构建产物 SHA256 不一致（Rust 构建不可字节复现）；` +
            `请删除 Gitee 上的残缺 Release ${tag}（会同时移除附件）后重新打 tag 全新发布，` +
            `禁止用跨运行的新哈希覆盖清单`
        );
    }
    release = existing;
    console.log(`远端双附件与本次产物字节一致，跳过建包与上传，仅补写清单`);
  } else {
    release = await request('releases', 'POST', {
      tag_name: tag,
      name: `A-SOUL Cut Tauri ${version}`,
      body: notes.releaseNotes.map((line) => `- ${line}`).join('\n'),
      target_commitish: 'master',
      prerelease: false,
    });
    if (!Number.isSafeInteger(release?.id))
      throw new Error('Release response missing id');
    // 只有两个包均成功上传，才让客户端看到新清单；中途失败不会修改旧清单。
    for (const item of plans) {
      const form = new FormData();
      form.append('access_token', token);
      form.append(
        'file',
        new Blob([fs.readFileSync(item.file)]),
        item.filename
      );
      const response = await fetch(
        `${api}/releases/${release.id}/attach_files`,
        {
          method: 'POST',
          body: form,
          // 海外 runner 上传 Gitee 常在长尾处卡死；3 分钟仍未完成即失败，
          // 交由本机 release:desktop:local 兜底，避免长时间空等计费。
          signal: AbortSignal.timeout(180000),
        }
      );
      if (!response.ok)
        throw new Error(
          `上传失败 HTTP ${response.status}；清单未更新，请核对远端 Release ${tag}`
        );
    }
  }
  await writeManifest();
  console.log(`发布完成：${page}/tag/${tag}`);
}
main().catch((error) => {
  if (error instanceof TypeError) {
    const detail = String(error.message || '网络错误').replace(
      /access_token=[^&\s)]*/gi,
      'access_token=***'
    );
    console.error(
      `发布网络请求失败（${detail}）；清单写入已自动重试，仍失败时可在 Actions 页 ` +
        `Re-run failed jobs 重跑 publish（同次运行会核对附件哈希后自动补清单）`
    );
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});
