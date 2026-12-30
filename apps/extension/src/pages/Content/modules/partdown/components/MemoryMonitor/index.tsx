// 开发期内存监控浮层：实时显示 JS 堆占用，可打标记看增量、做精确测量。
// 仅在开发环境挂载（由 inject.tsx 用 isDev 包裹），不会进入生产体验。
import { useEffect, useRef, useState } from 'react';
import Draggable from 'react-draggable';
import {
  formatBytes,
  getMemorySnapshot,
  isMemorySupported,
  measurePreciseMemory,
  MemorySnapshot,
} from '../../utils/memory';

const wrapStyle: React.CSSProperties = {
  position: 'fixed',
  right: 16,
  bottom: 16,
  zIndex: 999999,
  width: 230,
  padding: '10px 12px',
  borderRadius: 8,
  background: 'rgba(28, 28, 34, 0.92)',
  color: '#e6e6e6',
  fontSize: 12,
  lineHeight: 1.6,
  fontFamily: 'Menlo, Consolas, monospace',
  boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
  userSelect: 'none',
  cursor: 'move',
};

const barWrapStyle: React.CSSProperties = {
  height: 6,
  borderRadius: 3,
  background: 'rgba(255,255,255,0.15)',
  overflow: 'hidden',
  margin: '4px 0 6px',
};

const btnStyle: React.CSSProperties = {
  flex: 1,
  padding: '3px 0',
  fontSize: 11,
  color: '#e6e6e6',
  background: 'rgba(255,255,255,0.12)',
  border: 'none',
  borderRadius: 4,
  cursor: 'pointer',
};

const rowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
};

export const MemoryMonitor = () => {
  const [snap, setSnap] = useState<MemorySnapshot | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [marked, setMarked] = useState<MemorySnapshot | null>(null);
  const [precise, setPrecise] = useState<number | null>(null);
  const [preciseMsg, setPreciseMsg] = useState('');
  const [measuring, setMeasuring] = useState(false);
  const supported = useRef(isMemorySupported());

  const handlePreciseMeasure = async () => {
    setMeasuring(true);
    setPreciseMsg('');
    const res = await measurePreciseMemory();
    if (res.error) {
      setPrecise(null);
      setPreciseMsg(res.error);
    } else {
      setPrecise(res.bytes ?? 0);
      setPreciseMsg('');
    }
    setMeasuring(false);
  };

  useEffect(() => {
    if (!supported.current) return;
    const tick = () => setSnap(getMemorySnapshot());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  if (!supported.current) {
    return (
      <div style={{ ...wrapStyle, cursor: 'default' }}>
        当前浏览器不支持 performance.memory（需 Chromium 内核）
      </div>
    );
  }

  const usedRatio = snap ? snap.used / snap.limit : 0;
  const ratioColor =
    usedRatio > 0.85 ? '#ff5b5b' : usedRatio > 0.6 ? '#ffb020' : '#4ad991';
  const delta = snap && marked ? snap.used - marked.used : null;

  return (
    <Draggable cancel="button">
      <div style={wrapStyle}>
        <div style={{ ...rowStyle, marginBottom: collapsed ? 0 : 4 }}>
          <strong>内存监控</strong>
          <button
            style={{ ...btnStyle, flex: 'none', padding: '0 6px' }}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? '展开' : '收起'}
          </button>
        </div>

        {!collapsed && (
          <>
            <div style={barWrapStyle}>
              <div
                style={{
                  width: `${Math.min(usedRatio * 100, 100)}%`,
                  height: '100%',
                  background: ratioColor,
                  transition: 'width 0.3s',
                }}
              />
            </div>
            <div style={rowStyle}>
              <span>已用</span>
              <span style={{ color: ratioColor }}>
                {formatBytes(snap?.used)} ({(usedRatio * 100).toFixed(1)}%)
              </span>
            </div>
            <div style={rowStyle}>
              <span>已分配</span>
              <span>{formatBytes(snap?.total)}</span>
            </div>
            <div style={rowStyle}>
              <span>上限</span>
              <span>{formatBytes(snap?.limit)}</span>
            </div>
            {delta !== null && (
              <div style={rowStyle}>
                <span>较标记</span>
                <span style={{ color: delta >= 0 ? '#ffb020' : '#4ad991' }}>
                  {delta >= 0 ? '+' : ''}
                  {formatBytes(Math.abs(delta))}
                </span>
              </div>
            )}
            {(precise !== null || measuring || preciseMsg) && (
              <div style={rowStyle}>
                <span>精确测量</span>
                <span
                  style={{
                    color: preciseMsg ? '#ffb020' : undefined,
                    maxWidth: 150,
                    textAlign: 'right',
                  }}
                >
                  {measuring
                    ? '测量中…'
                    : preciseMsg
                    ? preciseMsg
                    : formatBytes(precise || 0)}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <button style={btnStyle} onClick={() => setMarked(snap)}>
                打标记
              </button>
              <button
                style={btnStyle}
                disabled={measuring}
                onClick={handlePreciseMeasure}
              >
                精确测量
              </button>
            </div>
          </>
        )}
      </div>
    </Draggable>
  );
};
