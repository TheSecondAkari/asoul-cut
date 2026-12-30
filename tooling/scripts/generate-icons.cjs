// 应用图标统一生成：从仓库唯一母图派生浏览器插件与 Tauri 桌面端的全部图标资产。
//
// 唯一手工维护的源：
//   assets/app-icon-source.png（建议真实 1024x1024 方形 PNG；圆角可由统一开关生成）
//
// 派生产物（全部入库，双主机出包直接读取）：
//   插件（webpack 从 src/assets/img 拷贝到扩展根，manifest 引用固定文件名）
//     apps/extension/src/assets/img/icon-34.png    工具栏图标
//     apps/extension/src/assets/img/icon-128.png   扩展管理页/商店图标
//   Tauri 桌面
//     apps/desktop-tauri/src-tauri/icons/icon.icns macOS .app（16~1024 阶梯）
//     apps/desktop-tauri/src-tauri/icons/icon.ico  Windows exe 打标
//     apps/desktop-tauri/public/icons/app-icon.png 运行时窗口图标（256）
//
// 为什么运行时 PNG 固定 256：ico 最大尺寸只到 256、窗口图标 200px 即足够，
// 不把兆级 1024 母图塞进桌面包。
//
// 压缩：每个尺寸经 UPNG 调色板量化（与 TinyPNG/pngquant 同类的 256 色有损
// 量化，逐尺寸独立调色板、透明走 tRNS），icns 可从全彩约 2.7MB 降到约
// 0.5MB，肉眼基本无差。png2icons 虽暴露 numOfColors 参数，但其 ICNS 路径
// 硬编码 forbidPlte=true（png2icons.js getCachedPNG），量化实际不生效，
// 因此 icns 各尺寸 PNG 块由本脚本手工生成并按容器格式拼装；16/32 的旧式
// PackBits 小块（体积可忽略）仍直接取自 png2icons。缩放统一用 png2icons
// 自带的 BICUBIC，无新增依赖。
//
// 用法（仓库根）：pnpm icons:generate [--rounded | --no-rounded]
// 一个开关同时控制插件 PNG、桌面 PNG、Windows ICO 与 macOS ICNS，母图不改写。
const fs = require('node:fs');
const path = require('node:path');
const png2icons = require('png2icons');
const UPNG = require('png2icons/lib/UPNG');
const Resize = require('png2icons/lib/resize3');

const repoRoot = path.resolve(__dirname, '../..');
const sourcePath = path.join(repoRoot, 'assets/app-icon-source.png');
// 统一圆角默认开关；命令行参数可覆盖。已带圆角的母图应关闭，避免重复裁切。
const defaultRounded = false;
// 圆角半径占边长的比例，0.22 表示 22%；不添加留白，也不填充原有透明区域。
const cornerRadiusRatio = 0.22;
let rounded = defaultRounded;
for (const arg of process.argv.slice(2)) {
  if (arg === '--rounded') {
    rounded = true;
  } else if (arg === '--no-rounded') {
    rounded = false;
  } else if (arg === '--help' || arg === '-h') {
    console.log(
      '用法：pnpm icons:generate [--rounded | --no-rounded]\n' +
        '  --rounded     所有图标统一裁透明圆角（半径为边长的 22%）\n' +
        '  --no-rounded  不裁圆角；不撤销母图已有的圆角\n' +
        '  无参数时使用脚本中的 defaultRounded（当前：' +
        defaultRounded +
        '）'
    );
    process.exit(0);
  } else {
    throw new Error(`未知参数：${arg}；使用 --help 查看用法`);
  }
}
// 调色板色数上限：256 是 PNG PLTE 的最大值，观感接近全彩。
const paletteColors = 256;
// 桌面运行时 PNG 边长：覆盖 ico 256 上限与窗口图标推荐 200px。
const runtimeIconSize = 256;

const outputs = [
  // [相对仓库根的输出路径, 边长]
  ['apps/extension/src/assets/img/icon-34.png', 34],
  ['apps/extension/src/assets/img/icon-128.png', 128],
  ['apps/desktop-tauri/public/icons/app-icon.png', runtimeIconSize],
];
const icnsPath = path.join(
  repoRoot,
  'apps/desktop-tauri/src-tauri/icons/icon.icns'
);

if (!fs.existsSync(sourcePath)) {
  throw new Error(`缺少图标母图：${path.relative(process.cwd(), sourcePath)}`);
}
const sourcePng = fs.readFileSync(sourcePath);

// ---- 解码为方形 RGBA（非方形图居中透明补边，与 png2icons 内部规则一致）----
function decodeQuadratic(pngBuffer) {
  const decoded = UPNG.decode(pngBuffer);
  const image = {
    data: new Uint8Array(UPNG.toRGBA8(decoded)[0]),
    width: decoded.width,
    height: decoded.height,
  };
  if (image.width === image.height) {
    return image;
  }
  const edge = Math.max(image.width, image.height);
  const offsetX = Math.floor((edge - image.width) / 2);
  const offsetY = Math.floor((edge - image.height) / 2);
  const squared = {
    data: new Uint8Array(edge * edge * 4),
    width: edge,
    height: edge,
  };
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const srcPos = (y * image.width + x) * 4;
      squared.data.set(
        image.data.subarray(srcPos, srcPos + 4),
        ((y + offsetY) * edge + (x + offsetX)) * 4
      );
    }
  }
  return squared;
}

// 在至少 1024px 的共享画布上生成圆角，再派生各尺寸，避免小母图放大圆角锯齿。
// 这里只改善轮廓，不会补回低分辨率母图的细节。
function roundQuadratic(image) {
  const edge = Math.max(image.width, 1024);
  const result = {
    data: new Uint8Array(edge * edge * 4),
    width: edge,
    height: edge,
  };
  if (edge === image.width) {
    result.data.set(image.data);
  } else {
    Resize.bicubicInterpolation(image, result);
  }
  const radius = edge * cornerRadiusRatio;
  const straightHalf = edge / 2 - radius;
  for (let y = 0; y < edge; y++) {
    const dy = Math.max(Math.abs(y + 0.5 - edge / 2) - straightHalf, 0);
    for (let x = 0; x < edge; x++) {
      const dx = Math.max(Math.abs(x + 0.5 - edge / 2) - straightHalf, 0);
      // 用像素中心到圆角边界的距离生成 1px 抗锯齿，仅乘原 alpha，保留已有透明度。
      const coverage = Math.max(
        0,
        Math.min(1, radius + 0.5 - Math.hypot(dx, dy))
      );
      const alphaIndex = (y * edge + x) * 4 + 3;
      result.data[alphaIndex] = Math.round(result.data[alphaIndex] * coverage);
    }
  }
  return result;
}

const originalQuadratic = decodeQuadratic(sourcePng);
const quadratic = rounded
  ? roundQuadratic(originalQuadratic)
  : originalQuadratic;
// ICO 与 ICNS 旧式小图也使用同一张处理后母图，避免只有 PNG 块带圆角。
const generationSourcePng = rounded
  ? Buffer.from(
      UPNG.encodeLL(
        [quadratic.data],
        quadratic.width,
        quadratic.height,
        3,
        1,
        8
      )
    )
  : sourcePng;
console.log(`统一圆角：${rounded ? '开启（半径 22%）' : '关闭'}`);

// BICUBIC 缩放到指定边长（按边长缓存，同像素的多个 icns 块复用）。
const resizedCache = new Map();
function resizeRgba(size) {
  if (size === quadratic.width) {
    return quadratic.data;
  }
  if (!resizedCache.has(size)) {
    const target = {
      data: new Uint8Array(size * size * 4),
      width: size,
      height: size,
    };
    Resize.bicubicInterpolation(quadratic, target);
    resizedCache.set(size, target.data);
  }
  return resizedCache.get(size);
}

// 256 色调色板 PNG（forbidPlte=false 才真正量化）。
function encodePalettePng(size) {
  return Buffer.from(
    UPNG.encode([resizeRgba(size)], size, size, paletteColors, [], false)
  );
}

function writeOutput(absPath, buffer) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

// ---- 1. 插件与桌面运行时 PNG（同一缩放 + 量化管线）----
for (const [relPath, size] of outputs) {
  const png = encodePalettePng(size);
  writeOutput(path.join(repoRoot, relPath), png);
  console.log(
    `${path.relative(
      process.cwd(),
      path.join(repoRoot, relPath)
    )}（${size}x${size}，${formatKb(png.length)}）`
  );
}

// ---- 2. macOS icns：逐尺寸量化 PNG 块 + png2icons 的 PackBits 小块 ----
// OSType 与尺寸对齐 png2icons 的阶梯；ic13/ic08 同为 256 像素、
// ic14/ic09 同为 512 像素（@2x 与标准尺寸在像素级相同），共享同一份 PNG。
const icnsPngSpecs = [
  ['ic12', 64],
  ['ic07', 128],
  ['ic13', 256],
  ['ic08', 256],
  ['ic14', 512],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
];
// il32/l8mk/is32/s8mk 为 macOS 旧版小图（PackBits RGB + 独立 alpha mask），
// 总体积约 5KB，直接从 png2icons 产物中原样抽取，避免重写古老编码。
const legacyTypes = new Set(['il32', 'l8mk', 'is32', 's8mk']);

function makeIcnsChunk(type, pngBody) {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'ascii');
  head.writeUInt32BE(pngBody.length + 8, 4);
  return Buffer.concat([head, pngBody]);
}

function extractRawChunks(icnsBuffer, wantedTypes) {
  const chunks = [];
  let offset = 8;
  while (offset < icnsBuffer.length) {
    const type = icnsBuffer.toString('ascii', offset, offset + 4);
    const length = icnsBuffer.readUInt32BE(offset + 4);
    if (wantedTypes.has(type)) {
      chunks.push(icnsBuffer.subarray(offset, offset + length));
    }
    offset += length;
  }
  return chunks;
}

const icnsChunks = [];
const pngBySize = new Map();
for (const [type, size] of icnsPngSpecs) {
  if (!pngBySize.has(size)) {
    pngBySize.set(size, encodePalettePng(size));
  }
  icnsChunks.push(makeIcnsChunk(type, pngBySize.get(size)));
}
const legacyIcns = png2icons.createICNS(
  generationSourcePng,
  png2icons.BICUBIC,
  0
);
icnsChunks.push(...extractRawChunks(legacyIcns, legacyTypes));

// icns 文件 = 8 字节文件头（'icns' + 含头总长度）+ 各块（每块自带 8 字节头）。
const icnsBody = Buffer.concat(icnsChunks);
const icnsFile = Buffer.alloc(8 + icnsBody.length);
icnsFile.write('icns', 0, 'ascii');
icnsFile.writeUInt32BE(icnsFile.length, 4);
icnsBody.copy(icnsFile, 8);
writeOutput(icnsPath, icnsFile);
console.log(
  `${path.relative(process.cwd(), icnsPath)}（${formatKb(
    icnsFile.length
  )}，16~1024 全尺寸）`
);

// ---- 自检：icns 结构可完整遍历，每个 PNG 块为合法调色板 PNG ----
(function verifyIcns() {
  let offset = 8;
  const seen = new Set();
  while (offset < icnsFile.length) {
    const type = icnsFile.toString('ascii', offset, offset + 4);
    const length = icnsFile.readUInt32BE(offset + 4);
    if (!legacyTypes.has(type)) {
      const decodedChunk = UPNG.decode(
        icnsFile.subarray(offset + 8, offset + length)
      );
      if (!decodedChunk.tabs || !decodedChunk.tabs.PLTE) {
        throw new Error(`${type} 块不是调色板 PNG，量化链路异常`);
      }
    }
    seen.add(type);
    offset += length;
  }
  if (offset !== icnsFile.length) {
    throw new Error('icns 长度不自洽');
  }
  for (const [type] of icnsPngSpecs) {
    if (!seen.has(type)) {
      throw new Error(`icns 缺少 ${type} 块`);
    }
  }
})();

// Tauri 编译期 PNG 必须是 RGBA；ico/icns 与同一母图一起派生。
const tauriIcons = path.join(repoRoot, 'apps/desktop-tauri/src-tauri/icons');
for (const [filename, size] of [
  ['32x32.png', 32],
  ['128x128.png', 128],
  ['128x128@2x.png', 256],
]) {
  const bytes = Buffer.from(
    UPNG.encodeLL([resizeRgba(size)], size, size, 3, 1, 8)
  );
  if (UPNG.decode(bytes).ctype !== 6) throw new Error('Tauri PNG must be RGBA');
  writeOutput(path.join(tauriIcons, filename), bytes);
}
writeOutput(path.join(tauriIcons, 'icon.icns'), icnsFile);
writeOutput(
  path.join(tauriIcons, 'icon.ico'),
  png2icons.createICO(generationSourcePng, png2icons.BICUBIC, 0)
);
writeOutput(
  path.join(repoRoot, 'apps/desktop-tauri/public/icons/app-icon.png'),
  encodePalettePng(runtimeIconSize)
);
console.log('All icons generated from assets/app-icon-source.png');

if (originalQuadratic.width < 1024) {
  console.log(
    `注意：母图仅 ${originalQuadratic.width}px，更大尺寸为放大产物；建议替换真实 1024x1024 母图后重跑。`
  );
}
