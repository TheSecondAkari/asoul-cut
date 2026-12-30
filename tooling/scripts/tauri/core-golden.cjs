// 旧实现已删除：只校验迁移前真实基线不可变，不以新实现重录旧语义。
// 内核等价检查由 core 的 algorithms/export 测试读取同一 fixture 完成。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../apps/desktop-tauri/src-tauri/core/fixtures');
const expected = {
  'legacy-golden.json': '2d588e6dc6b3187499eb2f04b650dc28ebdd0ba025cc070c9a8f03cbcd35aa8c',
  'companion-golden.json': 'ff7b303071c0b08c7bfc30d9e14ff6c157b728e7d49ceaad4819aa0cecd6004c',
};
try {
  if (process.argv.includes('--record')) throw new Error('迁移基线已冻结，不允许重录');
  for (const [name, hash] of Object.entries(expected)) {
    const bytes = fs.readFileSync(path.join(root, name));
    JSON.parse(bytes.toString('utf8'));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== hash)
      throw new Error(`${name} 已变化；不得用重录掩盖迁移差异`);
  }
  console.log('迁移前算法、磁盘、CLI 与伴随产物固定基线完整');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
