import { motion } from 'framer-motion';
import { Area, CartesianGrid, ComposedChart, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Street } from '../../engine/game';
import { type EquityStoreHook, useEquity } from '../../store/equityStore';
import { useSettings } from '../../store/settingsStore';
import { pct, STREET_NAME } from '../format';

// 색: 나 = 파랑, 컴퓨터 = 주황, 무승부 = 중립 회색 (어두운 패널에서 색각 이상 검증 통과)
const ME = '#3987e5';
const AI = '#d95926';
const TIE = '#6b6f6a';
const GRID = 'rgba(255,255,255,0.08)';
const AXIS = 'rgba(255,255,255,0.45)';

function Gauge({ store }: { store: EquityStoreHook }) {
  const live = store((s) => s.live);
  const p = live?.latest;
  const speed = useSettings((s) => s.animSpeed);
  const t = speed <= 0 ? { duration: 0 } : { duration: 0.35 / speed };
  if (!p) return <div className="gauge empty">카드를 받으면 승률을 계산합니다</div>;
  return (
    <div className="gauge">
      <div className="gauge-bar" role="img" aria-label={`승 ${pct(p.win)}, 무 ${pct(p.tie)}, 패 ${pct(p.lose)}`}>
        <motion.div className="seg" style={{ background: ME }} animate={{ flexGrow: Math.max(p.win, 0.0001) }} transition={t} />
        <motion.div className="seg" style={{ background: TIE }} animate={{ flexGrow: Math.max(p.tie, 0.0001) }} transition={t} />
        <motion.div className="seg" style={{ background: AI }} animate={{ flexGrow: Math.max(p.lose, 0.0001) }} transition={t} />
      </div>
      <div className="gauge-legend">
        <span><i style={{ background: ME }} />승 {pct(p.win)}</span>
        <span><i style={{ background: TIE }} />무 {pct(p.tie)}</span>
        <span><i style={{ background: AI }} />패 {pct(p.lose)}</span>
      </div>
      <div className="gauge-main">
        <span className="big">{pct(p.equity)}</span>
        <span className="muted">
          {p.exhaustive
            ? `정확한 값 · ${p.n.toLocaleString()}가지 보드 · ${p.elapsedMs.toFixed(0)}ms`
            : `± ${(p.halfWidth * 100).toFixed(2)}%p (95%) · ${p.n.toLocaleString()}회 · ${p.elapsedMs.toFixed(0)}ms`}
        </span>
      </div>
    </div>
  );
}

function ConvergenceChart({ store }: { store: EquityStoreHook }) {
  const live = store((s) => s.live);
  const data = (live?.trajectory ?? []).map((d) => ({ n: d.n, equity: d.equity * 100, band: [d.lo * 100, d.hi * 100] as [number, number] }));
  if (data.length < 2) return null;
  return (
    <div className="chart-block">
      <div className="chart-title">
        몬테카를로 수렴 · {STREET_NAME[live!.street]} <span className="muted">(띠 = 95% 신뢰구간)</span>
      </div>
      <ResponsiveContainer width="100%" height={130}>
        <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="n" type="number" scale="log" domain={['dataMin', 'dataMax']} tick={{ fill: AXIS, fontSize: 10 }} tickFormatter={(n: number) => (n >= 1000 ? `${n / 1000}k` : String(n))} stroke={GRID} allowDataOverflow />
          <YAxis domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} tickFormatter={(x: number) => `${x.toFixed(1)}%`} stroke={GRID} width={40} />
          <Tooltip
            contentStyle={{ background: '#101814', border: '1px solid #2c3a33', borderRadius: 6, fontSize: 12 }}
            labelFormatter={(n) => `${Number(n).toLocaleString()}회`}
            formatter={(value, name) =>
              name === 'band' && Array.isArray(value)
                ? [`${Number(value[0]).toFixed(2)} ~ ${Number(value[1]).toFixed(2)}%`, '95% 구간']
                : [`${Number(value).toFixed(2)}%`, '승률']
            }
          />
          <Area dataKey="band" stroke="none" fill={ME} fillOpacity={0.22} isAnimationActive={false} />
          <Line dataKey="equity" stroke={ME} strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

const ORDER: Street[] = ['preflop', 'flop', 'turn', 'river'];

function StreetChart({ store, opp }: { store: EquityStoreHook; opp: string }) {
  const byStreet = store((s) => s.byStreet);
  const data = ORDER.map((st) => {
    const p = byStreet.find((b) => b.street === st);
    return { street: STREET_NAME[st], me: p ? p.equity * 100 : null, ai: p ? (p.lose + p.tie / 2) * 100 : null };
  });
  return (
    <div className="chart-block">
      <div className="chart-title">단계별 승률 변화</div>
      <ResponsiveContainer width="100%" height={150}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="street" tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} />
          <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: AXIS, fontSize: 10 }} tickFormatter={(x: number) => `${x}%`} stroke={GRID} width={40} />
          <Tooltip
            contentStyle={{ background: '#101814', border: '1px solid #2c3a33', borderRadius: 6, fontSize: 12 }}
            formatter={(value, name) => [value === null ? '-' : `${Number(value).toFixed(1)}%`, name === 'me' ? '나' : opp]}
          />
          <Legend formatter={(v) => (v === 'me' ? '나' : opp)} wrapperStyle={{ fontSize: 11, color: AXIS }} iconType="plainline" />
          <Line dataKey="me" stroke={ME} strokeWidth={2} dot={{ r: 4, fill: ME, stroke: '#0f1713', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
          <Line dataKey="ai" stroke={AI} strokeWidth={2} dot={{ r: 4, fill: AI, stroke: '#0f1713', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** store: 오프라인(기본) 또는 온라인 승률 스토어, opp: 상대 이름 (다인원은 "상대들") */
export function EquityPanel({ store = useEquity, opp = '컴퓨터' }: { store?: EquityStoreHook; opp?: string }) {
  const mode = store((s) => s.mode);
  const opponents = store((s) => s.opponents);
  return (
    <section className="panel">
      <header className="panel-head">
        <h2>실시간 승률</h2>
        <span className="tag">{mode === 'player' ? `플레이어 시점 · 몬테카를로${opponents > 1 ? ` · 상대 ${opponents}명` : ''}` : '관전 시점 · 완전 탐색'}</span>
      </header>
      <p className="panel-note">
        {mode === 'player'
          ? opponents > 1
            ? `남은 상대 ${opponents}명의 핸드를 무작위로 가정하고, 모두를 이길 확률`
            : '상대 패를 모르는 상태에서 상대 핸드를 무작위로 가정한 승률'
          : '양쪽 패를 모두 알고 남은 보드를 전부 나열한 정확한 승률'}
      </p>
      <Gauge store={store} />
      <ConvergenceChart store={store} />
      <StreetChart store={store} opp={opp} />
    </section>
  );
}
