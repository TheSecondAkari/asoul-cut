// Tauri 边界门禁。TS AST 遍历导入及 IPC；Rust ACL 三方对账；生产资源检查 DEV 消除。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const app = path.join(root, 'apps/desktop-tauri');
const src = path.join(app, 'src');
const ts = require(path.join(app, 'node_modules/typescript'));
const errors = [];
const fail = (text) => errors.push(text);
for (const legacy of ['src/cli', 'src/platform/cli.ts', 'src-tauri/src/cli.rs', 'src-tauri/src/bin/asoul-cut-cli/main.rs']) {
  if (fs.existsSync(path.join(app, legacy)) && (!fs.statSync(path.join(app, legacy)).isDirectory() || walk(path.join(app, legacy)).some(file => path.basename(file) !== '.DS_Store'))) {
    fail(`原生 CLI 已切换，禁止恢复旧隐藏入口：${legacy}`);
  }
}
const nativeCliManifest = fs.readFileSync(path.join(app, 'src-tauri/cli/Cargo.toml'), 'utf8');
if (/^\s*(?:tauri(?:-[\w-]+)?|wry|tao|asoul-cut)\s*=/m.test(nativeCliManifest)) {
  fail('原生 CLI 不能依赖 Tauri、WebView 或 GUI crate');
}
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const file = path.join(directory, item.name);
    return item.isDirectory() ? walk(file) : [file];
  });
}
const graph = new Map();
const calls = new Set();
for (const file of walk(src).filter((name) => /\.tsx?$/.test(name))) {
  const name = path.relative(src, file).split(path.sep).join('/');
  const text = fs.readFileSync(file, 'utf8');
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const edges = [];
  graph.set(file, edges);
  function dependency(specifier, typeOnly) {
    if (
      specifier.startsWith('@tauri-apps/') &&
      !name.startsWith('platform/tauri/')
    )
      fail(`${name}: SDK belongs in platform/tauri`);
    if (specifier.startsWith('node:') || specifier.startsWith('@neutralinojs/'))
      fail(`${name}: forbidden runtime dependency ${specifier}`);
    if (!specifier.startsWith('.')) return;
    const base = path.resolve(path.dirname(file), specifier);
    const target = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ].find(
      (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    );
    if (!target) return; // TypeScript / Vite 负责无法解析的导入和静态资源。
    const relative = path.relative(src, target).split(path.sep).join('/');
    if (relative.startsWith('../') && !/\.(png|svg|jpg|webp)$/.test(relative))
      fail(`${name}: imports code outside Tauri app: ${specifier}`);
    if (name.startsWith('platform/') && /^(services|ui|cli)\//.test(relative))
      fail(`${name}: platform must not depend on services/UI/cli`);
    if (name.startsWith('services/') && /^(ui|cli)\//.test(relative))
      fail(`${name}: services must not depend on UI/cli`);
    if (name.startsWith('ui/') && relative.startsWith('platform/tauri/'))
      fail(`${name}: UI must use platform contracts`);
    if (name.startsWith('ui/') && relative.startsWith('cli/'))
      fail(`${name}: UI must not depend on the headless CLI layer`);
    if (name.startsWith('cli/') && relative.startsWith('ui/'))
      fail(`${name}: CLI must not depend on UI`);
    if (!typeOnly && /\.tsx?$/.test(target)) edges.push(target);
  }
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      let typeOnly = node.isTypeOnly || node.importClause?.isTypeOnly;
      const bindings = node.importClause?.namedBindings;
      if (
        !node.importClause?.name &&
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length
      )
        typeOnly ||= bindings.elements.every((item) => item.isTypeOnly);
      dependency(node.moduleSpecifier.text, typeOnly);
    }
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      const callee = node.expression.getText(ast);
      if (first && ts.isStringLiteral(first)) {
        if (callee === 'import' || callee === 'require')
          dependency(first.text, false);
        if (['call', 'runJob'].includes(callee)) calls.add(first.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  if (
    /\bNL_(?:OS|ARCH|CWD|PORT)\b|runNativeProcess|windowsCommand|powershell\.exe/.test(
      text
    )
  )
    fail(`${name}: legacy platform implementation remains`);
}
const visiting = new Set(),
  visited = new Set();
function cycle(file, chain = []) {
  if (visiting.has(file)) {
    fail(
      `Runtime import cycle: ${[...chain, file]
        .map((item) => path.relative(src, item))
        .join(' -> ')}`
    );
    return;
  }
  if (visited.has(file)) return;
  visiting.add(file);
  for (const dependency of graph.get(file) ?? [])
    cycle(dependency, [...chain, file]);
  visiting.delete(file);
  visited.add(file);
}
for (const file of graph.keys()) cycle(file);

const native = path.join(app, 'src-tauri');
// Rust 内核必须独立；GUI 只能在原生适配层调用它，不能倒向依赖窗口/运行时。
const core = path.join(native, 'core');
const coreManifest = fs.readFileSync(path.join(core, 'Cargo.toml'), 'utf8');
if (/^\s*(?:tauri(?:[-\w]*)?|wry|tao)\s*=/m.test(coreManifest))
  fail('Rust core must not depend on Tauri/WebView');
for (const file of walk(path.join(core, 'src')).filter((name) => name.endsWith('.rs'))) {
  const text = fs.readFileSync(file, 'utf8');
  if (/\b(?:tauri|wry|tao)::|#\[tauri::/.test(text))
    fail(`${path.relative(native, file)}: GUI runtime dependency in Rust core`);
}
const build = fs.readFileSync(path.join(native, 'build.rs'), 'utf8');
const declared = new Set(
  [...build.matchAll(/"([a-z]+_[a-z_]+)"/g)].map((match) => match[1])
);
const lib = fs.readFileSync(path.join(native, 'src/lib.rs'), 'utf8');
const handler = lib.match(/generate_handler!\[([\s\S]*?)\]/)?.[1] ?? '';
const registered = new Set(
  [...handler.matchAll(/::([a-z_]+)/g)]
    .map((match) => match[1])
    .filter((name) => declared.has(name))
);
const capability = JSON.parse(
  fs.readFileSync(path.join(native, 'capabilities/default.json'))
);
if (JSON.stringify(capability.windows) !== '["main"]' || capability.remote)
  fail('IPC capability must be main/local only');
const allowed = new Set(
  capability.permissions
    .filter((permission) => permission.startsWith('allow-'))
    .map((permission) => permission.slice(6).replaceAll('-', '_'))
);
for (const command of new Set([
  ...declared,
  ...registered,
  ...allowed,
  ...calls,
])) {
  if (
    !declared.has(command) ||
    !registered.has(command) ||
    !allowed.has(command) ||
    !calls.has(command)
  )
    fail(`IPC not aligned (build/lib/capability/TS): ${command}`);
}

// 版本一致性：package.json 唯一手工来源，Cargo.toml/Cargo.lock 漂移必须显式同步。
try {
  const { readVersions } = require('./sync-version.cjs');
  const versions = readVersions();
  if ([versions.cargo, versions.lock, versions.cli, versions.cliLock].some(v => v !== versions.pkg))
    fail(
      `版本不一致：package.json=${versions.pkg}、Cargo.toml=${versions.cargo}、Cargo.lock=${versions.lock}；` +
        '运行 pnpm --filter asoul-cut-desktop run sync-version 同步后提交'
    );
} catch (error) {
  fail(error.message);
}

if (!process.argv.includes('--source-only')) {
  const dist = path.join(app, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) fail('Missing Vite build');
  else
    for (const file of walk(dist).filter((name) =>
      /\.(js|html|css)$/.test(name)
    )) {
      if (
        /DevRegression|DEVREG_|开发回归|dev-regression|run_development_probe|verify_ffprobe/.test(
          fs.readFileSync(file, 'utf8')
        )
      )
        fail(`DEV residue in ${path.relative(app, file)}`);
    }
}
if (process.argv.includes('--self-test')) {
  const injected = path.join(src, `boundary-check-${process.pid}.ts`);
  try {
    fs.writeFileSync(injected, "import '@tauri-apps/api/core';\n", {
      flag: 'wx',
    });
    const result = spawnSync(process.execPath, [__filename, '--source-only'], {
      encoding: 'utf8',
    });
    if (
      result.status !== 1 ||
      !result.stderr.includes('SDK belongs in platform/tauri')
    )
      fail('Boundary violation did not fail with nonzero exit');
    else
      console.log(
        'Injected SDK violation rejected with exit 1; temporary source removed.'
      );
  } finally {
    fs.rmSync(injected, { force: true });
  }
}
for (const error of errors) console.error(error);
console.log(
  `Tauri boundaries/ACL/DEV: ${errors.length} error(s), ${graph.size} modules, ${calls.size} commands`
);
process.exitCode = errors.length ? 1 : 0;
