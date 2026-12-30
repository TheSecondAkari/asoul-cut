import React from 'react';
import ReactDOM from 'react-dom';
import { initializeNativeRuntime, windowReady } from './platform/runtime';
import {
  installGlobalDiagnostics,
  reportDiagnostic,
} from './services/diagnostics/diagnostics';
import { App } from './ui/App';

installGlobalDiagnostics();

async function start(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root element');
  try {
    await initializeNativeRuntime();
    ReactDOM.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
      root
    );
  } catch (error) {
    reportDiagnostic({
      level: 'ERROR',
      event: 'ui.startup',
      message: error instanceof Error ? error.message : String(error),
    });
    ReactDOM.render(
      <p role="alert">
        应用启动失败：{error instanceof Error ? error.message : String(error)}
      </p>,
      root
    );
  }
  // React 17 的 render 返回时 DOM 已提交。隐藏的 WKWebView 可能暂停动画帧，
  // 因此显示窗口不能等待 requestAnimationFrame，否则会与 visible:false 相互等待。
  await windowReady();
}
void start().catch((error) => {
  console.error('无法显示应用窗口', error);
});
