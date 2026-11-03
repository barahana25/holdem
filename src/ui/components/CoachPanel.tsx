import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import type { DecisionReview, HandReview, Verdict } from '../../engine/coach';
import { useCoach } from '../../store/coachStore';
import { useGame } from '../../store/gameStore';
import { useNav } from '../../store/navStore';
import { useSettings } from '../../store/settingsStore';
import { pct, STREET_NAME, won } from '../format';

// AI 코치: 핸드가 끝나면 내 결정을 하나씩 평가해 점수·판정·한 줄 조언을 보여준다 (D-028)

export const VERDICT_LABEL: Record<Verdict, string> = { brilliant: '탁월', best: '최선', excellent: '훌륭', good: '좋음', inaccuracy: '부정확', mistake: '실수', blunder: '블런더' };
/** 체스 복기처럼 기호도 함께 (색만으로 구분하지 않는다) */
export const VERDICT_ICON: Record<Verdict, string> = { brilliant: '!!', best: '★', excellent: '✓', good: '✓', inaccuracy: '?!', mistake: '?', blunder: '??' };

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

export function VerdictChip({ verdict, iconOnly = false }: { verdict: Verdict; iconOnly?: boolean }) {
  return (
    <span className={`verdict verdict-${verdict}${iconOnly ? ' icon-only' : ''}`} title={VERDICT_LABEL[verdict]}>
      <i>{VERDICT_ICON[verdict]}</i>
      {!iconOnly && VERDICT_LABEL[verdict]}
    </span>
  );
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

export function DecisionRow({ d, defaultOpen = false, onJump }: { d: DecisionReview; defaultOpen?: boolean; onJump?: () => void }) {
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
      <div className="d-note">
        {d.note}
        {onJump && (
          <button className="chip-btn d-jump" onClick={onJump} title="리플레이에서 이 결정 직전 장면으로">
            장면 ▸
          </button>
        )}
      </div>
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
              {d.street !== 'preflop' && d.oppAhead !== null && (
                <>
                  <span>실제</span>
                  <b className="muted">{d.oppAhead ? '상대 우위' : '내 우위'} (판정 무관)</b>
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

/**
 * 핸드 하나의 AI 코치 전체 평가 (D-043). 게임 중 옆 패널에 잠깐 보였던 것과 같은 내용을 리플레이에서 언제든 다시 본다.
 * onJump(n): n번째 결정 직전 장면으로 이동
 */
export function HandCoachReport({ review, onJump }: { review: HandReview; onJump?: (n: number) => void }) {
  if (review.decisions.length === 0) return null;
  return (
    <section className="panel coach hand-report">
      <header className="panel-head">
        <h2>AI 코치 전체 평가</h2>
        <span className="muted small">핸드 #{review.handNo} · 결정 {review.decisions.length}개</span>
      </header>
      <div className="coach-summary">
        <ScoreRing score={review.score} />
        <div className="coach-head">
          <div className="coach-headline">{review.headline}</div>
          <div className="muted small">
            🎯 정확도 {review.accuracy === null ? '–' : `${review.accuracy.toFixed(0)}%`} · 📉 손실 {review.lossBB.toFixed(1)}BB
          </div>
        </div>
      </div>
      <div className="decision-list">
        {review.decisions.map((d, n) => (
          <DecisionRow key={d.actionIndex} d={d} defaultOpen={review.worst === d && d.severity >= 0.25} onJump={onJump ? () => onJump(n) : undefined} />
        ))}
      </div>
    </section>
  );
}

/**
 * 리플레이 화면의 복기 (체스 복기식, D-031)
 *  - 내 결정 목록: 기호로 판정을 보이고, 누르면 그 결정 직전 장면으로 이동
 *  - mode 'before': 행동 직전 장면 → "이 자리에서 최선은 X, 당신은 Y"
 *  - mode 'after': 행동이 적용된 뒤 → 그 결정의 평가
 */
export function CoachNote({ review, decision, mode, onJump }: { review: HandReview; decision: DecisionReview | null; mode: 'before' | 'after' | null; onJump: (n: number) => void }) {
  const idx = decision ? review.decisions.indexOf(decision) : -1;
  return (
    <section className="panel coach-note">
      <header className="panel-head">
        <h2>복기</h2>
        <span className="muted small">
          {review.score ?? '–'}점 · 🎯 {review.accuracy === null ? '–' : `${review.accuracy.toFixed(0)}%`} · {review.headline}
        </span>
      </header>
      <div className="move-list" role="list" aria-label="내 결정">
        {review.decisions.map((d, n) => (
          <button key={d.actionIndex} role="listitem" className={`move${n === idx ? ' on' : ''}`} onClick={() => onJump(n)} title={`${VERDICT_LABEL[d.verdict]} · ${d.note}`}>
            <VerdictChip verdict={d.verdict} iconOnly />
            <span className="move-street">{STREET_NAME[d.street]}</span>
            <span className="move-action">{d.takenLabel}</span>
          </button>
        ))}
      </div>
      {decision ? (
        <>
          {mode === 'before' && (
            <div className={`vs-line verdict-bg-${decision.verdict}`}>
              <span>
                ✅ <b>{decision.bestLabel}</b>
              </span>
              <span className="muted">vs</span>
              <span>
                🙋 <b>{decision.takenLabel}</b>
              </span>
              <VerdictChip verdict={decision.verdict} />
              {decision.lossBB >= 0.05 && <span className="d-loss">−{decision.lossBB.toFixed(1)}BB</span>}
            </div>
          )}
          <DecisionRow key={decision.actionIndex} d={decision} defaultOpen={mode === 'before'} />
        </>
      ) : (
        <div className="muted small">결정을 누르면 그 장면으로 이동</div>
      )}
    </section>
  );
}

/**
 * 안내 복기 패널 (D-032): 처음부터 내 결정을 하나씩 따라가며 "상황 → 판단 근거 → 정당성"을 읽어 준다.
 * decision = 지금 멈춰 선 결정(행동 직전), atEnd = 핸드 끝(요약)
 */
export function ReviewGuide({
  review,
  decision,
  n,
  atEnd,
  playing,
  onNext,
  onRestart,
  onExit,
}: {
  review: HandReview | undefined;
  decision: DecisionReview | null;
  n: number;
  atEnd: boolean;
  playing: boolean;
  onNext: () => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const total = review?.decisions.length ?? 0;
  const counts = review ? (Object.keys(VERDICT_LABEL) as Verdict[]).map((v) => [v, review.decisions.filter((d) => d.verdict === v).length] as const).filter(([, c]) => c > 0) : [];
  return (
    <section className="panel coach-note guide">
      <header className="panel-head">
        <h2>복기 {atEnd ? '요약' : total ? `${Math.min(n + 1, total)} / ${total}` : ''}</h2>
        <div className="guide-actions">
          <button className="chip-btn" onClick={onRestart}>처음부터</button>
          {!atEnd && (
            <button className="btn primary" onClick={onNext} disabled={playing}>
              {playing ? '재생 중…' : decision ? '다음 결정 ▶' : '계속 ▶'} <kbd>Space</kbd>
            </button>
          )}
          <button className="chip-btn" onClick={onExit}>끝내기</button>
        </div>
      </header>
      {!review ? (
        <div className="muted small">평가를 준비하는 중…</div>
      ) : atEnd ? (
        <div className="guide-summary">
          <ScoreRing score={review.score} size={72} />
          <div>
            <div className="coach-headline">{review.headline}</div>
            <div className="muted small">🎯 {review.accuracy === null ? '–' : `${review.accuracy.toFixed(0)}%`} · 📉 {review.lossBB.toFixed(1)}BB · {total}결정</div>
            <div className="guide-counts">
              {counts.map(([v, c]) => (
                <span key={v}>
                  <VerdictChip verdict={v} /> {c}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : decision ? (
        <div className="guide-body">
          <div className="guide-row">{decision.situation}</div>
          <div className="guide-row">{decision.reasoning}</div>
          <div className={`guide-row verdict-bg-${decision.verdict} judge`}>
            <VerdictChip verdict={decision.verdict} /> <b>{decision.takenLabel}</b>
            <span className="guide-just">{decision.justification}</span>
          </div>
          <GuideDetail d={decision} />
        </div>
      ) : (
        <div className="muted small">{playing ? '▶ 재생 중…' : '▶ 계속'}</div>
      )}
    </section>
  );
}

/** 안내 복기의 '자세히' (후보별 EV 표) */
function GuideDetail({ d }: { d: DecisionReview }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button className="chip-btn" onClick={() => setOpen((o) => !o)}>
        {open ? '접기' : '자세히'}
      </button>
      {open && <OptionTable d={d} />}
    </div>
  );
}

/** 테이블 옆 패널: 가장 최근에 끝난 핸드의 평가 */
/** 컴퓨터 대전 테이블 옆 패널 (설정의 AI 코치 켜기/끄기를 따른다) */
export function CoachPanel() {
  const show = useSettings((s) => s.showCoach);
  const phase = useGame((s) => s.phase);
  const handNo = useGame((s) => s.visual.handNo);
  if (!show) return null;
  return <CoachFeedback handNo={handNo} resting={phase === 'handOver' || phase === 'matchOver' || phase === 'idle'} idle={phase === 'idle'} />;
}

/**
 * 가장 최근에 끝난 핸드의 평가. 온라인 방도 같이 쓴다.
 * resting: 핸드 사이인가 — 핸드가 진행 중이면 지난 평가를 접어 둔다 (지금 핸드에 대한 힌트로 오해하지 않게)
 */
export function CoachFeedback({ handNo, resting, idle }: { handNo: number; resting: boolean; idle: boolean }) {
  const latestId = useCoach((s) => s.latestId);
  const review = useCoach((s) => (latestId ? s.byHand[latestId] : undefined));
  const openCoach = useNav((s) => s.setTab);
  const phase = idle ? 'idle' : resting ? 'handOver' : 'playing';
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
                <div className="muted small">🎯 {current.accuracy === null ? '–' : `${current.accuracy.toFixed(0)}%`} · 📉 {current.lossBB.toFixed(1)}BB</div>
              </div>
            </div>
            <div className="decision-list">
              {current.decisions.map((d) => (
                <DecisionRow key={d.actionIndex} d={d} defaultOpen={current.worst === d && d.severity >= 0.25} />
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.div key="idle" className="muted small coach-idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {phase === 'idle' ? '핸드가 끝나면 평가합니다' : review && !resting ? '핸드 종료 후 평가' : '평가 중…'}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
