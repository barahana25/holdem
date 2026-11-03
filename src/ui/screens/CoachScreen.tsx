import { useEffect, useMemo } from 'react';
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { buildCoachReport, type CoachReport, type Verdict } from '../../engine/coach';
import { useCoach } from '../../store/coachStore';
import { useNav } from '../../store/navStore';
import { DecisionRow, ScoreRing, VERDICT_LABEL, VerdictChip } from '../components/CoachPanel';
import { pct, STREET_NAME } from '../format';
import { useRecords } from '../hooks/useRecords';

// 코치 리포트 화면: 저장된 모든 핸드를 평가(Worker)해 점수 추이·약점·최악의 결정을 보여준다 (D-028)

const ME = '#3987e5';
const GRID = 'rgba(255,255,255,0.08)';
const AXIS = 'rgba(255,255,255,0.5)';
const tooltipStyle = { background: '#101814', border: '1px solid #2c3a33', borderRadius: 6, fontSize: 12 };
const VERDICTS: Verdict[] = ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="tile-sub">{sub}</div>}
    </div>
  );
}

function ScoreTrend({ rep }: { rep: CoachReport }) {
  const data = rep.scoreSeries.map((p, i) => ({ i: i + 1, ...p }));
  if (data.length < 2) return <p className="muted small">핸드가 2개 이상 쌓이면 점수 추이를 그립니다.</p>;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="i" tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} width={32} />
        <Tooltip
          contentStyle={tooltipStyle}
          cursor={{ stroke: AXIS, strokeDasharray: '3 3' }}
          formatter={(v, name) => [Number(v).toFixed(0), name === 'rolling' ? '최근 10핸드 평균' : '핸드 점수']}
          labelFormatter={(_, p) => (p?.[0]?.payload ? `핸드 #${p[0].payload.handNo}` : '')}
        />
        <ReferenceLine y={85} stroke={AXIS} strokeDasharray="4 4" label={{ value: '실수 1개 = 85점', fill: AXIS, fontSize: 10, position: 'insideBottomRight' }} />
        <Scatter dataKey="score" name="score" fill="rgba(57,135,229,0.45)" shape="circle" r={3.5} isAnimationActive={false} />
        <Line type="monotone" dataKey="rolling" name="rolling" stroke={ME} strokeWidth={2} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** 판정 분포: 칸마다 글자로 수를 적어 색만으로 구분하지 않는다 */
function VerdictBar({ counts, total }: { counts: Record<Verdict, number>; total: number }) {
  if (!total) return null;
  return (
    <div className="verdict-bar" role="img" aria-label={VERDICTS.map((v) => `${VERDICT_LABEL[v]} ${counts[v]}`).join(', ')}>
      {VERDICTS.filter((v) => counts[v] > 0).map((v) => (
        <div key={v} className={`vseg verdict-bg-${v}`} style={{ flexGrow: counts[v] }} title={`${VERDICT_LABEL[v]} ${counts[v]}번 (${pct(counts[v] / total, 0)})`}>
          <span>
            {VERDICT_LABEL[v]} {counts[v]}
          </span>
        </div>
      ))}
    </div>
  );
}

export function CoachScreen() {
  const { data, error } = useRecords();
  const byHand = useCoach((s) => s.byHand);
  const progress = useCoach((s) => s.progress);
  const coachError = useCoach((s) => s.error);
  const reviewAll = useCoach((s) => s.reviewAll);
  const openReplay = useNav((s) => s.openReplay);

  const hands = data?.hands ?? [];
  useEffect(() => {
    if (hands.length) reviewAll(hands);
  }, [hands, reviewAll]);

  const reviews = useMemo(() => hands.map((h) => byHand[h.id]).filter((r) => r !== undefined), [hands, byHand]);
  const rep = useMemo(() => buildCoachReport(reviews), [reviews]);

  if (error) return <div className="panel">기록을 읽지 못했습니다: {error}</div>;
  if (!data) return <div className="panel muted">불러오는 중…</div>;
  if (hands.length === 0) return <div className="panel placeholder">아직 기록이 없습니다. 테이블에서 몇 핸드를 플레이하면 코치가 내 결정을 평가합니다.</div>;

  const mistakes = rep.verdictCounts.mistake + rep.verdictCounts.blunder;
  return (
    <div className="coach-screen">
      <section className="panel">
        <header className="panel-head">
          <h2>코치 리포트</h2>
          <span className="muted small">
            {progress ? `평가 중 ${progress.done} / ${progress.total}` : `${rep.handsReviewed}핸드 · 결정 ${rep.decisions}번 평가`}
            {coachError && ` · 오류: ${coachError}`}
          </span>
        </header>
        <p className="panel-note">
          코치는 어려움 AI와 같은 모델(상대 레인지 기준 승률 + 1단계 기대값)로 <b>내가 그 시점에 알 수 있던 정보만</b> 보고 결정을 평가합니다. 결과(이겼는지)가 아니라 결정을 봅니다.
          손실은 BB와 팟 크기 두 척도로 재고, 깊은 스택의 올인처럼 모델이 잘 다루지 못하는 선택은 점수에 작게만 반영하고 따로 표시합니다.
        </p>
        <div className="coach-overview">
          <ScoreRing score={rep.avgScore === null ? null : Math.round(rep.avgScore)} size={96} />
          <div className="tiles">
            <Tile label="정확도" value={rep.avgAccuracy === null ? '–' : `${rep.avgAccuracy.toFixed(1)}%`} sub={`결정 ${rep.decisions}번 평균 · 평균 점수 ${rep.avgScore === null ? '–' : rep.avgScore.toFixed(0)}`} />
            <Tile label="실수 · 큰 실수" value={`${mistakes}번`} sub={`결정 ${rep.decisions}번 중 ${pct(rep.decisions ? mistakes / rep.decisions : 0, 0)}`} />
            <Tile label="기대값 손실" value={`${rep.totalLossBB.toFixed(1)}BB`} sub={rep.lossPer100 === null ? '' : `100핸드당 ${rep.lossPer100.toFixed(0)}BB`} />
            <Tile label="최선 · 탁월" value={`${rep.verdictCounts.best + rep.verdictCounts.brilliant}번`} sub={`탁월 ${rep.verdictCounts.brilliant}번`} />
          </div>
        </div>
        <VerdictBar counts={rep.verdictCounts} total={rep.decisions} />
      </section>

      <div className="coach-row">
        <section className="panel">
          <header className="panel-head">
            <h2>점수 추이</h2>
            <span className="muted small">가로축 = 평가한 핸드 순서 · 점 = 핸드 점수 · 선 = 최근 10핸드 평균</span>
          </header>
          <ScoreTrend rep={rep} />
          <table className="period-table">
            <thead>
              <tr>
                <th>스트리트</th>
                <th>결정</th>
                <th>실수</th>
                <th>손실 합</th>
                <th>결정당</th>
              </tr>
            </thead>
            <tbody>
              {rep.byStreet.map((s) => (
                <tr key={s.street}>
                  <td>{STREET_NAME[s.street]}</td>
                  <td>{s.decisions}</td>
                  <td>{s.mistakes}</td>
                  <td className={s.lossBB > 0 ? 'neg' : ''}>{s.lossBB.toFixed(1)}BB</td>
                  <td>{s.avgLossBB.toFixed(2)}BB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel">
          <header className="panel-head">
            <h2>약점</h2>
            <span className="muted small">손실이 큰 유형부터</span>
          </header>
          {rep.weaknesses.length === 0 ? (
            <p className="muted">아직 두드러진 약점이 없습니다. 핸드가 더 쌓이면 유형별로 모아 보여줍니다.</p>
          ) : (
            <div className="weak-list">
              {rep.weaknesses.map((w, i) => (
                <article key={w.tag} className="weak">
                  <div className="weak-head">
                    <span className="weak-rank">{i + 1}</span>
                    <b>{w.title}</b>
                    <span className="muted small">
                      {w.count}번 · {w.lossBB.toFixed(1)}BB · 손실의 {pct(w.share, 0)}
                    </span>
                  </div>
                  <div className="weak-share">
                    <i style={{ width: `${Math.round(w.share * 100)}%` }} />
                  </div>
                  <p className="weak-advice">{w.advice}</p>
                  <div className="weak-examples">
                    {w.examples.map((e) => (
                      <button key={`${e.handId}-${e.decision.actionIndex}`} className="chip-btn" onClick={() => openReplay(e.handId)} title="리플레이에서 보기">
                        #{e.handNo} {STREET_NAME[e.decision.street]} {e.decision.takenLabel} · −{e.decision.lossBB.toFixed(1)}BB ▸
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
          {rep.strengths.length > 0 && (
            <>
              <h3 className="sub-h">잘하고 있는 것</h3>
              <ul className="strengths">
                {rep.strengths.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {rep.worstDecisions.length > 0 && (
        <section className="panel">
          <header className="panel-head">
            <h2>다시 볼 결정</h2>
            <span className="muted small">심각도 순 · 눌러서 근거 보기, ▸ 리플레이</span>
          </header>
          <div className="worst-list">
            {rep.worstDecisions.map((x) => (
              <div key={`${x.handId}-${x.decision.actionIndex}`} className="worst">
                <div className="worst-meta">
                  <span>핸드 #{x.handNo}</span>
                  <VerdictChip verdict={x.decision.verdict} />
                  <button className="chip-btn" onClick={() => openReplay(x.handId)}>
                    리플레이 ▸
                  </button>
                </div>
                <DecisionRow d={x.decision} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
