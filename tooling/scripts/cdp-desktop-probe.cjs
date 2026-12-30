#!/usr/bin/env node
/**
 * 通过 CDP 操作 Tauri 桌面窗口（开发态 WebView2 远程调试）。
 *
 * 启动窗口前需要给 WebView2 开启远程调试端口（PowerShell）：
 *   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
 *   pnpm dev:desktop   # 即 apps/desktop-tauri 的 tauri dev（Vite 1420）
 *
 * 用法：
 *   node tooling/scripts/cdp-desktop-probe.cjs targets
 *   node tooling/scripts/cdp-desktop-probe.cjs eval "<JS 表达式>"
 *     eval 在页面主世界执行，例如：
 *     node tooling/scripts/cdp-desktop-probe.cjs eval "location.href"
 *   node tooling/scripts/cdp-desktop-probe.cjs eval-file <js 文件>
 *     从文件读取表达式，避免 PowerShell 引号转义；文件内容应为 `(async () => {...})()`
 *   node tooling/scripts/cdp-desktop-probe.cjs click "<按钮文本>"
 *   node tooling/scripts/cdp-desktop-probe.cjs shot [输出 png 路径]
 *
 * 端口可用 --port=9223 参数或 DESKTOP_CDP_PORT 环境变量覆盖。
 * 仅用于本地开发验证；系统模态对话框（目录选择、凭据确认等）无法经 CDP
 * 操作，需人工。
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const repoRoot = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const portArg = args.find((a) => a.startsWith('--port='));
const port =
  (portArg && Number(portArg.split('=')[1])) ||
  process.env.DESKTOP_CDP_PORT ||
  9222;
const [command, ...rest] = args.filter((a) => !a.startsWith('--port='));

function resolveWs() {
  try {
    return require('ws');
  } catch {
    // pnpm 不把传递依赖提升到根 node_modules，按 .pnpm/ws@* 目录取最新版
    const pnpmDir = path.join(repoRoot, 'node_modules', '.pnpm');
    const candidates = fs
      .readdirSync(pnpmDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^ws@\d/.test(d.name))
      .map((d) => path.join(pnpmDir, d.name, 'node_modules', 'ws'))
      .sort();
    for (const candidate of candidates.reverse()) {
      try {
        return require(candidate);
      } catch {
        // 继续尝试下一个版本
      }
    }
    throw new Error('未找到 ws 依赖，请先在仓库根执行 pnpm install');
  }
}

function httpGetJson(urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve(JSON.parse(body)));
      })
      .on('error', reject);
  });
}

async function connectPage() {
  const targets = await httpGetJson('/json');
  const page = targets.find(
    (t) => t.type === 'page' && /127\.0\.0\.1:\d+/.test(t.url)
  );
  if (!page) {
    throw new Error(
      `CDP ${port} 未找到应用页面目标，确认窗口已带 --remote-debugging-port 启动`
    );
  }
  const WebSocket = resolveWs();
  const ws = new WebSocket(page.webSocketDebuggerUrl, {
    perMessageDeflate: false,
  });
  let nextId = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  ws.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      message.error
        ? reject(new Error(message.error.message))
        : resolve(message.result);
    }
  });
  await send('Runtime.enable');
  return { send, close: () => ws.close() };
}

async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new Error(
      details.exception?.description ||
        details.text ||
        'Runtime.evaluate failed'
    );
  }
  return result.result.value;
}

async function main() {
  if (!command) {
    throw new Error('缺少子命令：targets | eval | click | shot');
  }

  if (command === 'targets') {
    const targets = await httpGetJson('/json');
    for (const t of targets) {
      console.log(`${t.type.padEnd(10)} ${t.title || '(无标题)'}  ${t.url}`);
    }
    return;
  }

  const client = await connectPage();
  try {
    if (command === 'eval') {
      const expression = rest[0];
      if (!expression) throw new Error('eval 需要一个 JS 表达式参数');
      // 直接在页面主世界求值；Tauri IPC 走全局 __TAURI_INTERNALS__，无需注入客户端。
      const value = await evaluate(
        client.send,
        `(async () => { return (${expression}); })()`
      );
      console.log(
        typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      );
    } else if (command === 'eval-file') {
      const file = rest[0];
      if (!file) throw new Error('eval-file 需要一个 JS 文件路径参数');
      const source = fs.readFileSync(file, 'utf8');
      const value = await evaluate(
        client.send,
        `(async () => { return (${source}); })()`
      );
      console.log(
        typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      );
    } else if (command === 'click') {
      const label = rest[0];
      if (!label) throw new Error('click 需要按钮文本参数');
      const clicked = await evaluate(
        client.send,
        `(() => {
          const btn = Array.from(document.querySelectorAll('button,[role=button]'))
            .find((b) => b.textContent.trim() === ${JSON.stringify(label)});
          if (!btn) return false;
          btn.click();
          return true;
        })()`
      );
      if (!clicked) throw new Error(`未找到文本为「${label}」的按钮`);
      await new Promise((r) => setTimeout(r, 600));
      const text = await evaluate(
        client.send,
        `(document.body?.innerText || '').slice(0, 400)`
      );
      console.log(`已点击「${label}」，当前页面文本：\n${text}`);
    } else if (command === 'shot') {
      const output =
        rest[0] || path.join(repoRoot, 'apps/desktop-tauri/.tmp/cdp-shot.png');
      fs.mkdirSync(path.dirname(output), { recursive: true });
      const result = await client.send('Page.captureScreenshot', {
        format: 'png',
      });
      fs.writeFileSync(output, Buffer.from(result.data, 'base64'));
      console.log(`截图已保存：${output}`);
    } else {
      throw new Error(`未知子命令：${command}`);
    }
  } finally {
    client.close();
  }
}

main().catch((error) => {
  console.error(`cdp-desktop-probe: ${error.message}`);
  process.exit(1);
});
