const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const files = [
  'README.md',
  'AGENTS.md',
  'tooling/scripts/README.md',
  'apps/desktop-tauri/AGENTS.md',
  'apps/desktop-tauri/README.md',
  '.trae/specs/desktop-tauri-migration/spec.md',
  '.trae/specs/desktop-tauri-migration/tasks.md',
  '.trae/specs/desktop-tauri-migration/acceptance.md',
  'apps/extension/AGENTS.md',
  ...fs.readdirSync(path.join(root, 'docs'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => `docs/${file}`),
];
let errors = 0;
for (const file of files) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (/^(?:[a-z]+:|#)/i.test(target)) continue;
    const local = decodeURIComponent(target.split('#')[0]);
    if (!fs.existsSync(path.resolve(root, path.dirname(file), local))) {
      console.error(`${file}: missing local link ${target}`);
      errors++;
    }
  }
}
console.log(`Checked local file links in ${files.length} maintained documents (${errors} errors).`);
process.exitCode = errors ? 1 : 0;
