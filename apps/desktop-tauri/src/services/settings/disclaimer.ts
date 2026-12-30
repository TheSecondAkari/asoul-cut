/**
 * 软件声明条款唯一来源：GUI 各版本首次启动弹窗、设置页与无头 CLI 的免责门禁共用。
 * GUI 每个应用版本均须手动确认；修改条款需同步发布页说明。
 */
export const disclaimerItems: readonly string[] = [
  '本软件只提供视频解析，不提供任何资源上传、存储到服务器的功能。',
  '本软件仅解析来自 B 站 UP 主上传的普通单视频、合集和分集视频。',
  '本软件解析得到的内容均来自 UP 主上传、分享，其版权均归原作者所有。',
  '本软件仅可用作学习交流使用，未经原作者授权，禁止用于其他用途。',
  '本软件是免费纯净的，禁止以任何付费方式分发该软件。',
  '因使用本软件产生的版权问题，软件作者概不负责。',
];

/** CLI 场景的完整声明文本（stderr 打印，不依赖任何 UI）。 */
export function formatDisclaimerText(): string {
  const lines = disclaimerItems.map((item, index) => `${index + 1}. ${item}`);
  return ['软件声明：', ...lines].join('\n');
}
