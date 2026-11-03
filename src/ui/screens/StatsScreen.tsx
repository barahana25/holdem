import { useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { multiToStatHand } from '../../engine/multi';
import { aggregateByPeriod, buildHeatmap, type PeriodUnit, type StatHand, summarize } from '../../engine/stats';
import { exportAll, importData } from '../../services/exportImport';
import { clearAll } from '../../services/records';
import { HEAT_METRICS, type HeatMetric, Heatmap } from '../components/Heatmap';
import { pct, won } from '../format';
import { useRecords } from '../hooks/useRecords';

const WIN = '#3987e5';
const LOSS = '#d95926';
const NEG = '#e66767';
const GRID = 'rgba(255,255,255,0.08)';
const AXIS = 'rgba(255,255,255,0.5)';
const tooltipStyle = { background: '#101814', border: '1px solid #2c3a33', borderRadius: 6, fontSize: 12 };

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="tile-sub">{sub}</div>}
    </div>
  );
}

const signed = (n: number) => (n >= 0 ? `+${won(n)}` : `−${won(-n)}`);

function DataTools({ onChanged }: { onChanged: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const doExport = async () => {
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `holdem-records-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setMsg(`매치 ${data.matches.length}개, 핸드 ${data.hands.length}개를 내보냈습니다`);
  };

  const doImport = async (file: File) => {
    try {
      const r = await importData(JSON.parse(await file.text()));
      setMsg(
        `가져오기: 매치 ${r.addedMatches}개, 핸드 ${r.addedHands}개 추가 · 중복 ${r.skipped}개 건너뜀` +
          (r.errors.length ? ` · 오류 ${r.errors.length}개 (${r.errors.slice(0, 2).join(', ')})` : ''),
      );
      onChanged();
    } catch (e) {
      setMsg(`가져오기 실패: ${String(e)}`);
    }
  };

  return (
    <div className="data-tools">
      <button className="btn" onClick={() => void doExport()}>JSON 내보내기</button>
      <button className="btn" onClick={() => fileRef.current?.click()}>JSON 가져오기</button>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && void doImport(e.target.files[0])} />
      {confirmClear ? (
        <>
          <button className="btn danger" onClick={() => void clearAll().then(() => { setConfirmClear(false); setMsg('모든 기록을 삭제했습니다'); onChanged(); })}>
            정말 전부 삭제
          </button>
          <button className="btn" onClick={() => setConfirmClear(false)}>취소</button>
        </>
      ) : (
        <button className="btn" onClick={() => setConfirmClear(true)}>기록 초기화</button>
      )}
      {msg && <span className="muted small">{msg}</span>}
    </div>
  );
}

export function StatsScreen() {
  const { data, error, reload } = useRecords();
  const [metric, setMetric] = useState<HeatMetric>('theoretical');
  const [unit, setUnit] = useState<PeriodUnit>('day');

  const matches = data?.matches ?? [];
  // 1대1 기록과 다인원 기록을 같은 통계로 (다인원은 "나 대 나머지")
  const hands = useMemo<StatHand[]>(() => [...(data?.hands ?? []), ...(data?.multiHands ?? []).map(multiToStatHand)].sort((a, b) => a.startedAt - b.startedAt), [data]);
  const summary = useMemo(() => summarize(hands, matches), [hands, matches]);
  const grid = useMemo(() => buildHeatmap(hands), [hands]);
  const periods = useMemo(() => aggregateByPeriod(hands, matches, unit), [hands, matches, unit]);

  if (error) return <div className="panel">기록을 읽지 못했습니다: {error}</div>;
  if (!data) return <div className="panel muted">불러오는 중…</div>;

  const s = summary;
  return (
    <div className="stats">
      <section className="panel">
        <header className="panel-head">
          <h2>누적 전적</h2>
          <DataTools onChanged={reload} />
        </header>
        {hands.length === 0 ? (
          <p className="muted">아직 기록이 없습니다. 테이블에서 게임을 하면 핸드마다 자동으로 저장됩니다.</p>
        ) : (
          <div className="tiles">
            <Tile label="게임" value={`${s.matches.wins}승 ${s.matches.losses}패`} sub={`승률 ${pct(s.matches.winRate)}${s.matches.abandoned ? ` · 진행·중단 ${s.matches.abandoned}` : ''}`} />
            <Tile label="핸드" value={`${s.hands.total.toLocaleString()}핸드`} sub={`승 ${s.hands.won} · 패 ${s.hands.lost} · 찹 ${s.hands.split} (승률 ${pct(s.hands.winRate)})`} />
            <Tile label="순손익" value={signed(s.chips.net)} sub={`핸드당 ${signed(Math.round(s.chips.perHand))}`} />
            <Tile label="획득 / 손실" value={`${won(s.chips.won)} / ${won(s.chips.lost)}`} sub={`최대 +${won(s.chips.biggestWin)} / −${won(-s.chips.biggestLoss)}`} />
            <Tile label="쇼다운 승률" value={pct(s.showdown.winRate)} sub={`쇼다운 ${s.showdown.count}번`} />
            <Tile label="폴드율" value={pct(s.folds.rate)} sub={`프리플랍 폴드 ${pct(s.folds.preflopRate)}`} />
            <Tile label="VPIP" value={pct(s.vpip)} sub="프리플랍에 자발적으로 칩을 넣은 비율" />
          </div>
        )}
      </section>

      <div className="stats-row">
        <section className="panel">
          <header className="panel-head">
            <h2>시작 핸드 169가지</h2>
            <div className="segmented">
              {HEAT_METRICS.map((m) => (
                <button key={m.id} className={metric === m.id ? 'on' : ''} onClick={() => setMetric(m.id)} title={m.hint}>
                  {m.label}
                </button>
              ))}
            </div>
          </header>
          <p className="panel-note">{HEAT_METRICS.find((m) => m.id === metric)!.hint}</p>
          <Heatmap grid={grid} metric={metric} />
        </section>

        <section className="panel">
          <header className="panel-head">
            <h2>기간별 기록</h2>
            <div className="segmented">
              {(['day', 'week', 'month'] as const).map((u) => (
                <button key={u} className={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>
                  {u === 'day' ? '일별' : u === 'week' ? '주별' : '월별'}
                </button>
              ))}
            </div>
          </header>
          {periods.length === 0 ? (
            <p className="muted">기록이 없습니다</p>
          ) : (
            <>
              <div className="chart-title">게임 승패</div>
              <ResponsiveContainer width="100%" height={190}>
                <BarChart data={periods} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} />
                  <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} width={32} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="matchWins" name="승" stackId="m" fill={WIN} maxBarSize={48} />
                  <Bar dataKey="matchLosses" name="패" stackId="m" fill={LOSS} radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
              <div className="chart-title">칩 변동 (핸드 손익 합)</div>
              <ResponsiveContainer width="100%" height={190}>
                <BarChart data={periods} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} />
                  <YAxis
                    tick={{ fill: AXIS, fontSize: 11 }}
                    stroke={GRID}
                    width={52}
                    domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]}
                    tickFormatter={(v: number) => (Math.abs(v) >= 10_000 ? `${(v / 1000).toFixed(0)}k` : `${(v / 1000).toFixed(1)}k`)}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    formatter={(v) => [signed(Number(v)), '칩 변동']}
                    labelFormatter={(l, p) => `${l} · ${p?.[0]?.payload?.hands ?? 0}핸드`}
                  />
                  <ReferenceLine y={0} stroke={AXIS} />
                  <Bar dataKey="chipDelta" name="칩 변동" radius={[4, 4, 0, 0]} maxBarSize={48}>
                    {periods.map((p) => (
                      <Cell key={p.key} fill={p.chipDelta >= 0 ? WIN : NEG} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <table className="period-table">
                <thead>
                  <tr><th>기간</th><th>게임</th><th>핸드</th><th>핸드 승률</th><th>칩 변동</th></tr>
                </thead>
                <tbody>
                  {[...periods].reverse().map((p) => (
                    <tr key={p.key}>
                      <td>{p.key}</td>
                      <td>{p.matchWins}승 {p.matchLosses}패</td>
                      <td>{p.hands}</td>
                      <td>{pct(p.hands ? p.handWins / p.hands : 0)}</td>
                      <td className={p.chipDelta >= 0 ? 'pos' : 'neg'}>{signed(p.chipDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
