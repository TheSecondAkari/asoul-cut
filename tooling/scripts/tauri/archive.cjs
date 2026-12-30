// 绿色包归档基础设施：明确条目、Unix mode、回读解压内容哈希；不包含发布业务。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const yazl = require('yazl');

const sha256 = (buffer) =>
  crypto.createHash('sha256').update(buffer).digest('hex');
const hashFile = (file) => sha256(fs.readFileSync(file));
const forbidden =
  /(?:^|\/)(?:curl(?:\.exe)?|libcurl[^/]*|curl-ca-bundle\.crt|ffprobe(?:\.exe)?|node(?:\.exe)?|node_modules|\.tmp|cache|private|fixtures|DevRegression)(?:\/|$)/i;

function entriesFor(directory, prefix = path.basename(directory)) {
  const entries = [{ name: `${prefix}/`, mode: 0o40755 }];
  for (const item of fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const source = path.join(directory, item.name);
    const name = `${prefix}/${item.name}`;
    if (forbidden.test(name) || item.isSymbolicLink())
      throw new Error(`Forbidden package entry: ${name}`);
    if (item.isDirectory()) entries.push(...entriesFor(source, name));
    else {
      const size = fs.statSync(source).size;
      if (!size) throw new Error(`Empty package entry: ${name}`);
      const executable =
        /\.exe$/i.test(name) ||
        /\/MacOS\/[^/]+$|\/ffmpeg\/ffmpeg$/.test(name);
      entries.push({
        name,
        source,
        mode: executable ? 0o100755 : 0o100644,
        size,
        hash: hashFile(source),
      });
    }
  }
  return entries;
}

// 普通 ZIP（发布包远小于 ZIP64 门槛）；回读不仅比较目录，还校验每个解压文件的 SHA256。
function inspectArchive(file, { includeContent = false } = {}) {
  const bytes = fs.readFileSync(file);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (
      bytes.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + bytes.readUInt16LE(i + 20) === bytes.length
    ) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('Missing ZIP central directory');
  let offset = bytes.readUInt32LE(end + 16);
  const entries = [];
  const seen = new Set();
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50)
      throw new Error('Invalid ZIP entry');
    const nameLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (
      seen.has(name) ||
      forbidden.test(name) ||
      name.startsWith('/') ||
      name.split('/').includes('..')
    )
      throw new Error(`Unsafe/duplicate ZIP entry: ${name}`);
    seen.add(name);
    const local = bytes.readUInt32LE(offset + 42);
    if (bytes.readUInt32LE(local) !== 0x04034b50)
      throw new Error('Invalid ZIP local header');
    const start =
      local +
      30 +
      bytes.readUInt16LE(local + 26) +
      bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20));
    const method = bytes.readUInt16LE(offset + 10);
    if (method !== 0 && method !== 8)
      throw new Error('Unsupported ZIP compression');
    const content = method === 8 ? zlib.inflateRawSync(data) : data;
    const size = bytes.readUInt32LE(offset + 24);
    if (content.length !== size || (!name.endsWith('/') && !size))
      throw new Error(`ZIP size mismatch: ${name}`);
    entries.push({
      name,
      size,
      hash: sha256(content),
      mode: bytes.readUInt32LE(offset + 38) >>> 16,
      host: bytes[offset + 5],
      ...(includeContent ? { content } : {}),
    });
    offset +=
      46 +
      nameLength +
      bytes.readUInt16LE(offset + 30) +
      bytes.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw new Error('ZIP central directory length mismatch');
  return entries;
}

async function archive(directory, target) {
  const expected = entriesFor(directory);
  const zip = new yazl.ZipFile();
  for (const entry of expected) {
    if (entry.source)
      zip.addFile(entry.source, entry.name, { mode: entry.mode });
    else zip.addEmptyDirectory(entry.name, { mode: entry.mode });
  }
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(target);
    output.on('error', reject).on('close', resolve);
    zip.on('error', reject);
    zip.outputStream.on('error', reject).pipe(output);
    zip.end();
  });
  const actual = inspectArchive(target);
  if (actual.length !== expected.length)
    throw new Error('ZIP entry count mismatch');
  const byName = new Map(actual.map((entry) => [entry.name, entry]));
  for (const entry of expected) {
    const found = byName.get(entry.name);
    if (
      !found ||
      found.mode !== entry.mode ||
      found.host !== 3 ||
      (entry.source && (found.size !== entry.size || found.hash !== entry.hash))
    )
      throw new Error(`ZIP content/mode mismatch: ${entry.name}`);
  }
  return hashFile(target);
}

module.exports = { archive, inspectArchive, hashFile };
