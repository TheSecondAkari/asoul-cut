/**
 * DEV 回归面板的内联样式常量。
 * 服务范围：dev/DevRegression 容器与 dev/RegressionCaseRow。
 * 刻意使用内联样式而非 CSS 文件：随 import.meta.env.DEV 门控一起被生产构建
 * 死代码消除，安装包不残留任何回归入口样式痕迹。
 */
import type { CSSProperties } from 'react';

export const pageStyle: CSSProperties = {
  width: '100%',
  maxWidth: '100%',
  minWidth: 0,
};

export const samplesRowStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  marginTop: 14,
};

export const toolbarStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  marginTop: 16,
};

export const listStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  minWidth: 0,
};

export const sectionHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  margin: '14px 0 2px',
  fontSize: 13,
  fontWeight: 700,
  color: '#1f6f5b',
};

export const sectionHeaderFirstStyle: CSSProperties = {
  ...sectionHeaderStyle,
  marginTop: 0,
};

export const rowStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 12,
  minWidth: 0,
  padding: '10px 12px',
  background: '#f7f9f8',
  border: '1px solid #e0e5e3',
  borderRadius: 8,
};

export const metaStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  flex: '1 1 280px',
  minWidth: 0,
};

export const metaTitleStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  fontSize: 13,
};

export const metaDescStyle: CSSProperties = {
  overflow: 'hidden',
  color: '#6c7774',
  fontSize: 11.5,
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

export const stateStyle: CSSProperties = {
  flex: '1 1 220px',
  minWidth: 0,
  fontSize: 12,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

export const rowActionStyle: CSSProperties = {
  flex: '0 0 auto',
  marginLeft: 'auto',
};

export const statusBaseStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
};

/** 行级状态阶段 -> 文案颜色（queued/idle 灰、进行/完成绿、跳过/暂停琥珀、失败红）。 */
export const statusColor: Record<string, string> = {
  idle: '#6c7774',
  queued: '#6c7774',
  preparing: '#1f6f5b',
  running: '#1f6f5b',
  completed: '#1f6f5b',
  skipped: '#8a5a17',
  failed: '#b3402a',
};

export const tagBaseStyle: CSSProperties = {
  padding: '1px 7px',
  fontSize: 10.5,
  fontWeight: 600,
  borderRadius: 999,
};

export const cleanupButtonStyle: CSSProperties = {
  marginLeft: 'auto',
  color: '#8a4b3f',
  borderColor: '#e0c4bc',
};

export const stopButtonStyle: CSSProperties = {
  color: '#ffffff',
  background: '#b3402f',
  borderColor: '#b3402f',
};

export const confirmationStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 10,
  marginTop: 12,
  padding: '10px 12px',
  border: '1px solid #e1c8a2',
  borderRadius: 6,
  background: '#fff8ea',
};
