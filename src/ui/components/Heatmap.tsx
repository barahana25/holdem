import { useState } from 'react';
import type { HeatCell } from '../../engine/stats';
import { pct, won } from '../format';

// 169 시작핸드 히트맵. 대각선 = 페어, 위 = 수티드, 아래 = 오프수트

export type HeatMetric = 'count' | 'theoretical' | 'actual' | 'delta' | 'edge';

export const HEAT_METRICS: { id: HeatMetric; label: string; hint: string }[] = [
  { id: 'count', label: '발생 빈도', hint: '받은 횟수 (기대 빈도 대비)' },
  { id: 'theoretical', label: '이론 승률', hint: '프리플랍 승률 평균 (무작위 상대 가정)' },
  { id: 'actual', label: '실제 승률', hint: '그 핸드로 실제로 이긴 비율 (찹 0.5)' },
  { id: 'delta', label: '평균 손익', hint: '핸드당 평균 칩 증감' },
  { id: 'edge', label: '실제 − 이론', hint: '양수면 이론보다 잘 풀린 핸드' },
];

// 순차(크기): 파랑 한 색의 밝기 단계. 어두운 배경 위에서 값이 클수록 밝다
const SEQ = ['#16304f', '#184f95', '#1c5cab', '#256abf', '#2a78d6', '#3987e5', '#5598e7', '#86b6ef'];
// 발산(부호): 빨강 ← 회색 → 파랑
const NEG = '#e66767';
const MID = '#383835';
const POS = '#3987e5';

function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t));
  return `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function value(c: HeatCell, m: HeatMetric): number | null {
  switch (m) {
    case 'count': return c.count || null;
    case 'theoretical': return c.theoreticalEquity;
    case 'actual': return c.actualWinRate;
    case 'delta': return c.avgDelta;
    case 'edge': return c.edge;
  }
}

function fmt(v: number | null, m: HeatMetric): string {
  if (v === null) return '';
  if (m === 'count') return String(v);
  if (m === 'delta') return v >= 0 ? `+${(v / 1000).toFixed(1)}k` : `${(v / 1000).toFixed(1)}k`;
  if (m === 'edge') return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}`;
  return (v * 100).toFixed(0);
}

export function Heatmap({ grid, metric }: { grid: HeatCell[][]; metric: HeatMetric }) {
  const [hover, setHover] = useState<HeatCell | null>(null);
  const cells = grid.flat();
  const vals = cells.map((c) => value(c, metric)).filter((v): v is number => v !== null);
  const diverging = metric === 'delta' || metric === 'edge';
  const maxAbs = Math.max(...vals.map(Math.abs), 1e-9);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);

  const colorOf = (v: number | null): string => {
    if (v === null) return 'transparent';
    if (diverging) return v >= 0 ? mix(MID, POS, Math.min(v / maxAbs, 1)) : mix(MID, NEG, Math.min(-v / maxAbs, 1));
    const t = hi > lo ? (v - lo) / (hi - lo) : 1;
    return SEQ[Math.min(SEQ.length - 1, Math.floor(t * SEQ.length))]!;
  };

  return (
    <div className="heatmap-wrap">
      <div className="heatmap" role="grid" aria-label="169 시작핸드 히트맵">
        {cells.map((c) => {
          const v = value(c, metric);
          const bg = colorOf(v);
          const light = !diverging && v !== null && SEQ.indexOf(bg) >= 6;
          return (
            <div
              key={c.key}
              role="gridcell"
              className={`hcell${c.count === 0 ? ' empty' : ''}${c.row === c.col ? ' pair' : ''}${hover?.key === c.key ? ' hover' : ''}`}
              style={{ background: bg, color: light ? '#0b1a2c' : undefined }}
              onMouseEnter={() => setHover(c)}
              onMouseLeave={() => setHover(null)}
              title={`${c.key} · ${c.count}회`}
            >
              <span className="hkey">{c.key}</span>
              <span className="hval">{fmt(v, metric)}</span>
            </div>
          );
        })}
      </div>
      <div className="heat-detail">
        {hover ? (
          <>
            <b>{hover.key}</b> · {hover.count}회 (기대 {pct(hover.expectedFreq, 2)})
            {hover.count > 0 && (
              <>
                {' '}· 이론 {pct(hover.theoreticalEquity ?? 0)} · 실제 {pct(hover.actualWinRate ?? 0)} · 평균 {hover.avgDelta! >= 0 ? '+' : '−'}
                {won(Math.abs(Math.round(hover.avgDelta!)))}
              </>
            )}
          </>
        ) : (
          <span className="muted">칸에 마우스를 올리면 자세히 보입니다 · 위 삼각형 수티드(s), 아래 삼각형 오프수트(o), 대각선 페어</span>
        )}
      </div>
      <div className="heat-legend">
        {diverging ? (
          <>
            <span>손해</span>
            <i style={{ background: `linear-gradient(90deg, ${NEG}, ${MID}, ${POS})` }} />
            <span>이득</span>
          </>
        ) : (
          <>
            <span>{metric === 'count' ? '적음' : '낮음'}</span>
            <i style={{ background: `linear-gradient(90deg, ${SEQ.join(',')})` }} />
            <span>{metric === 'count' ? '많음' : '높음'}</span>
          </>
        )}
      </div>
    </div>
  );
}
