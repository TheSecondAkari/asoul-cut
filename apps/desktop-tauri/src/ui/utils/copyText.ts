/** 复制文本到系统剪贴板：优先 Clipboard API，WebView 不支持时回退 execCommand。 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand('copy')) {
      throw new Error('剪贴板复制失败');
    }
  } finally {
    document.body.removeChild(textarea);
  }
}
