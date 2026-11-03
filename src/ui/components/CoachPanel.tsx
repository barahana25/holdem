import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import type { DecisionReview, HandReview, Verdict } from '../../engine/coach';
import { useCoach } from '../../store/coachStore';
import { useGame } from '../../store/gameStore';
import { useNav } from '../../store/navStore';
import { useSettings } from '../../store/settingsStore';
import { pct, STREET_NAME, won } from '../format';

// AI 코치: 핸드가 끝나면 내 결정을 하나씩 평가해 점수·판정·한 줄 조언을 보여준다 (D-028)

export const VERDICT_LABEL: Record<Verdict, string> = { good: '좋은 선택', ok: '무난', minor: '아쉬움', mistake: '실수', blunder: '큰 실수' };

/** 점수 색: 80 이상 파랑(좋음) → 60 금색 → 그 아래 주황 */
export function scoreTone(score: number): string {
  return score >= 80 ? 'good' : score >= 60 ? 'mid' : 'bad';
}

export function ScoreRing({ score, size = 64 }: { score: number | null; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const filled = score === null ? 0 : (score / 100) * c;
  return (
    <div className={`score-ring ${score === null ? '' : scoreTone(score)}`} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="6" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          initial={{ strokeDasharray: `0 ${c}` }}
          animate={{ strokeDasharray: `${filled} ${c - filled}` }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        />
      </svg>
      <div className="score-num">{score === null ? '–' : score}</div>
    </div>
  );
}

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict verdict-${verdict}`}>{VERDICT_LABEL[verdict]}</span>;
}

/** 결정 하나의 상세: 후보별 EV 표 */
function OptionTable({ d }: { d: DecisionReview }) {
  const bb = d.bb || 1;
  return (
    <table className="dbg-table coach-options">
      <thead>
        <tr>
          <th>선택지</th>
          <th>기대값</th>
        </tr>
      </thead>
      <tbody>
        {d.options.map((o) => {
          const isTaken = o.label === d.takenLabel || (d.taken.allIn && o.action.type === 'allin');
          const isBest = o.label === d.bestLabel;
          return (
            <tr key={o.label} className={`${isTaken ? 'taken' : ''}${isBest ? ' best' : ''}${o.gated ? ' gated' : ''}`}>
              <td>
                {o.label}
                {isTaken && <span className="mini-tag">내 선택</span>}
                {isBest && !isTaken && <span className="mini-tag gold">최선</span>}
                {o.gated && <span className="mini-tag muted" title="코치 기준으로 권하지 않는 선택">비권장</span>}
              </td>
              <td className={o.ev >= 0 ? 'pos' : 'neg'}>{(o.ev / bb).toFixed(2)}BB</td>
            </tr>
          );
        })}
        {!d.options.some((o) => o.label === d.takenLabel || (d.taken.allIn && o.action.type === 'allin')) && (
          <tr className="taken">
            <td>
              {d.takenLabel}
              <span className="mini-tag">내 선택</span>
            </td>
            <td className={d.evTaken >= 0 ? 'pos' : 'neg'}>{(d.evTaken / bb).toFixed(2)}BB</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export function DecisionRow({ d, defaultOpen = false }: { d: DecisionReview; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`decision verdict-bg-${d.verdict}`}>
      <button className="decision-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="d-street">{STREET_NAME[d.street]}</span>
        <span className="d-action">{d.takenLabel}</span>
        <VerdictChip verdict={d.verdict} />
        <span className="d-loss">{d.lossBB >= 0.05 ? `−${d.lossBB.toFixed(1)}BB` : ''}</span>
        <span className="d-caret">{open ? '▾' : '▸'}</span>
      </button>
      <div className="d-note">{d.note}</div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="d-detail" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="dbg-grid">
              <span>추정 승률</span>
              <b>
                {pct(d.equity)} <span className="muted">(상대 레인지 상위 {pct(d.rangeTop, 0)})</span>
              </b>
              <span>팟 오즈</span>
              <b>{d.callAmount > 0 ? `${pct(d.potOdds)} (콜 ${won(d.callAmount)} / 팟 ${won(d.pot)})` : `– (팟 ${won(d.pot)})`}</b>
              <span>손실</span>
              <b>
                {d.lossBB.toFixed(2)}BB · 팟의 {pct(d.lossPot, 0)}
              </b>
              {d.street !== 'preflop' && (
                <>
                  <span>결과 참고</span>
                  <b className="muted">{d.oppAhead ? '이때 실제로는 상대가 앞서 있었습니다' : '이때 실제로는 내가 앞서 있었습니다'} (판정과 무관)</b>
                </>
              )}
            </div>
            <OptionTable d={d} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 리플레이 화면: 현재 단계까지의 마지막 내 결정 */
export function CoachNote({ review, decision }: { review: HandReview; decision: DecisionReview | null }) {
  return (
    <section className="panel coach-note">
      <header className="panel-head">
        <h2>코치</h2>
        <span className="muted small">이 핸드 {review.score ?? '–'}점 · {review.headline}</span>
      </header>
      {decision ? <DecisionRow key={decision.actionIndex} d={decision} /> : <div className="muted small">내가 행동한 뒤의 단계로 이동하면 그 결정의 평가가 나타납니다.</div>}
    </section>
  );
}

/** 테이블 옆 패널: 가장 최근에 끝난 핸드의 평가 */
export function CoachPanel() {
  const show = useSettings((s) => s.showCoach);
  const latestId = useCoach((s) => s.latestId);
  const review = useCoach((s) => (latestId ? s.byHand[latestId] : undefined));
  const phase = useGame((s) => s.phase);
  const handNo = useGame((s) => s.visual.handNo);
  const openCoach = useNav((s) => s.setTab);
  if (!show) return null;
  // 핸드가 진행 중이면 지난 핸드 평가는 접어 둔다 (지금 핸드에 대한 힌트로 오해하지 않게)
  const resting = phase === 'handOver' || phase === 'matchOver' || phase === 'idle';
  const current = review && review.handNo === handNo && resting ? review : null;

  return (
    <section className="panel coach">
      <header className="panel-head">
        <h2>AI 코치</h2>
        <button className="chip-btn" onClick={() => openCoach('coach')}>
          약점 리포트
        </button>
      </header>
      <AnimatePresence mode="wait">
        {current ? (
          <motion.div key={current.handId} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
            <div className="coach-summary">
              <ScoreRing score={current.score} />
              <div className="coach-head">
                <div className="coach-headline">{current.headline}</div>
                <div className="muted small">
                  결정 {current.decisions.length}번 · 손실 {current.lossBB.toFixed(1)}BB
                </div>
              </div>
            </div>
            <div className="decision-list">
              {current.decisions.map((d) => (
                <DecisionRow key={d.actionIndex} d={d} defaultOpen={current.worst === d && d.verdict !== 'ok' && d.verdict !== 'good'} />
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.div key="idle" className="muted small coach-idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {phase === 'idle' ? '게임을 시작하면 핸드가 끝날 때마다 내 결정을 평가합니다.' : review && !resting ? '핸드가 끝나면 이번 핸드의 결정을 평가합니다.' : '평가 중…'}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
