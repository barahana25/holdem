import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { DIFFICULTY } from '../../engine/ai';
import { formatCards, parseCards } from '../../engine/cards';
import type { MultiHandRecord } from '../../engine/multi';
import type { AnyHandRecord, HandRecord } from '../../engine/records';
import type { HandReview } from '../../engine/coach';
import { useCoach } from '../../store/coachStore';
import { useNav } from '../../store/navStore';
import { scaled, useSettings } from '../../store/settingsStore';
import { ActionLog } from '../components/ActionLog';
import { CoachNote, DecisionRow, ReviewGuide, ScoreRing, VerdictChip } from '../components/CoachPanel';
import { MultiTable } from '../components/MultiTable';
import { ShareButton } from '../components/ShareButton';
import { Table } from '../components/Table';
import { applyMultiStep, expandMultiEvents, initialMultiVisual, multiSoundsForStep, multiStepDuration, type MVisualState, type MVisualStep } from '../director/multiVisual';
import { applyStep, expandEvents, initialVisual, stepDuration, type VisualState, type VisualStep } from '../director/visual';
import { won } from '../format';
import { useHotkeys } from '../hooks/useHotkeys';
import { useRecords } from '../hooks/useRecords';
import { playSounds } from '../sound/player';
import { type SoundName, soundsForStep } from '../sound/sounds';

// 지난 핸드를 한 단계씩 다시 보기. 저장된 이벤트를 게임과 같은 연출 감독으로 재생한다 (D-016)
// 1대1과 다인원(D-037)은 연출 감독만 다르고, 재생·복기 제어는 useReplay 하나를 같이 쓴다.

const RESULT_TEXT = { win: '승리', loss: '패배', abandoned: '중단', 'in-progress': '진행 중' } as const;
const fmtDate = (ts: number) => new Date(ts).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

type AnyStep = VisualStep | MVisualStep;

interface ReplayInput<S, St extends AnyStep> {
  rec: AnyHandRecord;
  steps: St[];
  states: S[];
  duration(step: St): number;
  sounds(step: St, prev: S, next: S): SoundName[];
  active: boolean;
  autoGuide: boolean;
  /** 열자마자 n번째 내 결정 직전 장면으로 (코치 기록에서 "장면 ▸") */
  startDecision?: number;
}

const isMine = (s: AnyStep) => s.kind === 'engine' && s.event.t === 'action' && s.event.seat === 0;
const isBoundary = (s: AnyStep) => s.kind === 'engine' && (s.event.t === 'street' || s.event.t === 'showdown' || s.event.t === 'award');

/** 재생 위치·자동 재생·결정 점프·안내 복기 (D-031, D-032) */
function useReplay<S, St extends AnyStep>({ rec, steps, states, duration, sounds, active, autoGuide, startDecision }: ReplayInput<S, St>) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [guided, setGuided] = useState(false);
  const [stopAt, setStopAt] = useState<number | null>(null);
  const speed = useSettings((s) => s.animSpeed);
  const sound = useSettings((s) => s.sound);

  useEffect(() => {
    setIndex(0);
    setPlaying(false);
  }, [rec]);
  useEffect(() => setIndex((i) => Math.min(i, states.length - 1)), [states]);

  useEffect(() => {
    if (!playing) return;
    if (index >= states.length - 1 || (stopAt !== null && index >= stopAt)) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => {
      // 다음 단계(steps[index])가 화면에 반영되는 시점에 그 단계의 소리를 낸다
      if (sound) playSounds(sounds(steps[index]!, states[index]!, states[index + 1]!));
      setIndex((i) => i + 1);
    }, Math.max(scaled(duration(steps[index]!), speed || 1), 60));
    return () => clearTimeout(t);
  }, [playing, index, states, steps, speed, sound, stopAt, duration, sounds]);

  const last = states.length - 1;
  const go = (i: number) => {
    setPlaying(false);
    setIndex(Math.max(0, Math.min(last, i)));
  };
  const nextStreet = () => {
    const j = steps.findIndex((s, k) => k >= index && isBoundary(s));
    go(j >= 0 ? j + 1 : last);
  };

  const review = useCoach((s) => s.byHand[rec.id]);
  const reviewAll = useCoach((s) => s.reviewAll);
  const busy = useCoach((s) => s.progress !== null);
  useEffect(() => {
    // 화면이 게임 전체를 평가하는 중이면 (목록의 점수) 그 작업을 끊지 않는다
    if (!review && !busy) reviewAll([rec]);
  }, [rec, review, reviewAll, busy]);
  // 내 행동 단계의 위치 (n번째 결정 ↔ steps[humanSteps[n]])
  const humanSteps = useMemo(() => steps.flatMap((s, k) => (isMine(s) ? [k] : [])), [steps]);
  const atDecision = humanSteps.indexOf(index);
  const applied = humanSteps.filter((k) => k < index).length;
  const mode: 'before' | 'after' | null = atDecision >= 0 ? 'before' : applied > 0 ? 'after' : null;
  const decision = mode === 'before' ? review?.decisions[atDecision] ?? null : mode === 'after' ? review?.decisions[applied - 1] ?? null : null;
  const jumpDecision = (n: number) => humanSteps[n] !== undefined && go(humanSteps[n]!);
  const prevDecision = () => jumpDecision(atDecision >= 0 ? atDecision - 1 : applied - 1);
  const nextDecision = () => jumpDecision(atDecision >= 0 ? atDecision + 1 : applied);

  const playUntil = (target: number) => {
    setStopAt(target);
    setPlaying(true);
  };
  const startGuide = () => {
    setGuided(true);
    setIndex(0);
    playUntil(humanSteps[0] ?? last);
  };
  const guideNext = () => {
    if (index >= last) return;
    playUntil(humanSteps[atDecision >= 0 ? atDecision + 1 : applied] ?? last);
  };
  const exitGuide = () => {
    setGuided(false);
    setStopAt(null);
    setPlaying(false);
  };
  useEffect(() => {
    if (autoGuide && humanSteps.length) startGuide();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.id, autoGuide]);
  useEffect(() => {
    if (startDecision !== undefined && humanSteps[startDecision] !== undefined) go(humanSteps[startDecision]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.id, startDecision]);

  const toggle = () => (setStopAt(null), index >= last ? (go(0), setPlaying(true)) : setPlaying((p) => !p));
  useHotkeys(
    {
      ArrowRight: () => go(index + 1),
      ArrowLeft: () => go(index - 1),
      ArrowUp: prevDecision,
      ArrowDown: nextDecision,
      ' ': () => (guided ? guideNext() : toggle()),
      Home: () => go(0),
      End: () => go(last),
    },
    active,
  );

  const controls = (extra?: ReactNode) => (
    <div className="replay-controls">
      <button className={`btn${guided ? '' : ' primary'}`} onClick={guided ? exitGuide : startGuide} disabled={!humanSteps.length} title="처음부터 내 결정을 하나씩 따라가며 설명">
        {guided ? '복기 끝내기' : '복기 시작'}
      </button>
      <button className="btn" onClick={() => go(0)} title="처음 (Home)">⏮</button>
      <button className="btn" onClick={() => go(index - 1)} title="이전 (←)">◀</button>
      <button className="btn" onClick={toggle} title="재생/정지 (Space)">{playing ? '정지' : '재생'}</button>
      <button className="btn" onClick={() => go(index + 1)} title="다음 (→)">▶</button>
      <button className="btn" onClick={nextStreet} title="다음 스트리트">⏭</button>
      <button className="btn" onClick={prevDecision} disabled={!humanSteps.length} title="이전 내 결정 (↑)">◀ 결정</button>
      <button className="btn" onClick={nextDecision} disabled={!humanSteps.length} title="다음 내 결정 (↓)">결정 ▶</button>
      <input type="range" min={0} max={last} value={index} onChange={(e) => go(Number(e.target.value))} aria-label="재생 위치" />
      {extra}
    </div>
  );

  const coach = (
    <>
      {guided && <ReviewGuide review={review} decision={mode === 'before' ? decision : null} n={atDecision >= 0 ? atDecision : applied} atEnd={index >= last} playing={playing} onNext={guideNext} onRestart={startGuide} onExit={exitGuide} />}
      {!guided && review && review.decisions.length > 0 && <CoachNote review={review} decision={decision} onJump={jumpDecision} />}
    </>
  );

  return { state: states[index]!, controls, coach };
}

const Signed = ({ x }: { x: number }) => (
  <b className={x >= 0 ? 'pos' : 'neg'}>
    {x >= 0 ? '+' : '−'}
    {won(Math.abs(x))}
  </b>
);

export function HandPlayer({ rec, active, autoGuide = false, shareable = true, startDecision }: { rec: HandRecord; active: boolean; autoGuide?: boolean; shareable?: boolean; startDecision?: number }) {
  const [reveal, setReveal] = useState(true);
  const steps = useMemo(() => expandEvents(rec.events, { revealOpponent: reveal }), [rec, reveal]);
  // 각 단계까지 적용한 화면 상태를 미리 만들어 둔다 (앞뒤로 자유롭게 이동)
  const states = useMemo(() => {
    const out: VisualState[] = [initialVisual(rec.stacksStart)];
    for (const s of steps) out.push(applyStep(out.at(-1)!, s));
    return out;
  }, [steps, rec]);
  const { state: v, controls, coach } = useReplay({ rec, steps, states, duration: stepDuration, sounds: soundsForStep, active, autoGuide, startDecision });
  const r = rec.result;
  return (
    <div className="replay-main">
      <div className="replay-head">
        <div>
          <b>핸드 #{rec.handNo}</b> · 블라인드 {won(rec.blinds.sb)}/{won(rec.blinds.bb)} · 나 {formatCards(parseCards(rec.hole[0].join(' ')))} vs AI {formatCards(parseCards(rec.hole[1].join(' ')))}
        </div>
        <span className="head-tags">{shareable && <ShareButton rec={rec} />}</span>
      </div>
      <Table visual={v} turn={null} />
      {controls(
        <label className="check">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> 상대 카드 공개
        </label>,
      )}
      <div className="replay-facts">
        <span>
          결과: {r.winner === 'split' ? '무승부' : r.winner === 0 ? '승리' : '패배'} ({r.endedBy === 'fold' ? '폴드' : '쇼다운'}) · <Signed x={r.playerDelta} />
        </span>
        {r.descriptions && <span>나 {r.descriptions[0]} · AI {r.descriptions[1]}</span>}
      </div>
      {coach}
    </div>
  );
}

const multiSounds = (step: MVisualStep, prev: MVisualState) => multiSoundsForStep(step, prev);

/** 다인원 핸드: 내가 본 것만 저장돼 있으므로 "상대 카드 공개"는 없다 (쇼다운 공개분만) */
export function MultiHandPlayer({ rec, active, autoGuide = false, shareable = true, startDecision }: { rec: MultiHandRecord; active: boolean; autoGuide?: boolean; shareable?: boolean; startDecision?: number }) {
  const steps = useMemo(() => expandMultiEvents(rec.events), [rec]);
  const states = useMemo(() => {
    const out: MVisualState[] = [initialMultiVisual(rec.n, rec.stacksStart)];
    for (const s of steps) out.push(applyMultiStep(out.at(-1)!, s));
    return out;
  }, [steps, rec]);
  const { state: v, controls, coach } = useReplay({ rec, steps, states, duration: multiStepDuration, sounds: multiSounds, active, autoGuide, startDecision });
  const r = rec.result;
  return (
    <div className="replay-main">
      <div className="replay-head">
        <div>
          <b>핸드 #{rec.handNo}</b> · {rec.n}인 · 블라인드 {won(rec.blinds.sb)}/{won(rec.blinds.bb)} · 나 {formatCards(parseCards(rec.hole[0]!.join(' ')))}
        </div>
        <span className="head-tags">{shareable && <ShareButton rec={rec} />}</span>
      </div>
      <MultiTable visual={v} names={rec.names} />
      {controls()}
      <div className="replay-facts">
        <span>
          결과: {r.winners.includes(0) ? (r.winners.length > 1 ? '나눔' : '승리') : '패배'} ({r.endedBy === 'fold' ? '폴드' : '쇼다운'}) · <Signed x={r.playerDelta} />
        </span>
        {r.myDescription && <span>나 {r.myDescription}</span>}
      </div>
      {coach}
    </div>
  );
}

export const isMulti = (r: AnyHandRecord): r is MultiHandRecord => 'kind' in r && r.kind === 'multi';

/**
 * 이 게임의 핸드별 코치 평가를 한 화면에 (게임 중 테이블 옆 AI 코치에 떴던 것과 같은 내용).
 * onOpen(핸드, n): 그 핸드를 재생 화면으로 열고 n번째 내 결정 직전 장면으로
 */
function MatchCoachLog({ hands, byHand, onOpen, currentId }: { hands: AnyHandRecord[]; byHand: Record<string, HandReview | undefined>; onOpen: (handId: string, n?: number) => void; currentId: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 지금 재생 중인 핸드 카드가 보이게 — 상자 안에서만 스크롤한다 (scrollIntoView는 페이지까지 움직인다, D-030)
    const b = box.current;
    const card = currentId ? b?.querySelector<HTMLElement>(`[data-hand="${currentId}"]`) : null;
    if (b && card) b.scrollTop = card.offsetTop - b.offsetTop - 4;
  }, [currentId, hands.length]);
  if (hands.length === 0) return <div className="panel muted">보여 줄 핸드가 없습니다</div>;
  return (
    <div className="coach-log" ref={box}>
      {hands.map((h) => {
        const rv = byHand[h.id];
        const delta = h.result.playerDelta;
        return (
          <section key={h.id} data-hand={h.id} className={`panel coach coach-card${h.id === currentId ? ' current' : ''}`}>
            <header className="panel-head">
              <h2>
                핸드 #{h.handNo} <span className="muted small">{h.startingHand}</span>
              </h2>
              <span className={`small ${delta >= 0 ? 'pos' : 'neg'}`}>
                {delta >= 0 ? '+' : '−'}
                {won(Math.abs(delta))}
              </span>
              <button className="chip-btn" onClick={() => onOpen(h.id)}>
                재생 ▸
              </button>
            </header>
            {!rv ? (
              <div className="muted small">평가 중…</div>
            ) : rv.decisions.length === 0 ? (
              <div className="muted small">평가할 내 결정이 없습니다</div>
            ) : (
              <>
                <div className="coach-summary">
                  <ScoreRing score={rv.score} size={52} />
                  <div className="coach-head">
                    <div className="coach-headline">{rv.headline}</div>
                    <div className="muted small">
                      🎯 {rv.accuracy === null ? '–' : `${rv.accuracy.toFixed(0)}%`} · 📉 {won(Math.round(rv.loss))}
                    </div>
                  </div>
                </div>
                <div className="decision-list">
                  {rv.decisions.map((d, n) => (
                    <DecisionRow key={d.actionIndex} d={d} onJump={() => onOpen(h.id, n)} />
                  ))}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function ReplayScreen({ active }: { active: boolean }) {
  const { data, error } = useRecords();
  const [matchId, setMatchId] = useState<string | null>(null);
  const [handId, setHandId] = useState<string | null>(null);
  // 코치 화면에서 "리플레이에서 보기"로 넘어온 핸드는 안내 복기를 바로 시작한다
  const [autoGuideId, setAutoGuideId] = useState<string | null>(null);
  const wanted = useNav((s) => s.replayHandId);
  const all = useMemo<AnyHandRecord[]>(() => [...(data?.hands ?? []), ...(data?.multiHands ?? [])], [data]);
  useEffect(() => {
    if (!wanted || !data) return;
    const h = all.find((x) => x.id === wanted);
    if (h) {
      setMatchId(h.matchId);
      setHandId(h.id);
      setAutoGuideId(h.id);
    }
    useNav.setState({ replayHandId: null });
  }, [wanted, data, all]);

  const matches = useMemo(() => [...(data?.matches ?? [])].reverse(), [data]);
  const currentMatch = matchId ?? matches[0]?.id ?? null;
  const hands = useMemo(() => all.filter((h) => h.matchId === currentMatch).sort((a, b) => a.handNo - b.handNo), [all, currentMatch]);
  const rec = hands.find((h) => h.id === handId) ?? hands.at(-1) ?? null;
  // 핸드 목록에 점수·판정을 보이려고 이 게임의 핸드를 모두 평가한다 (D-043)
  const byHand = useCoach((s) => s.byHand);
  const reviewAll = useCoach((s) => s.reviewAll);
  useEffect(() => {
    if (hands.length && hands.some((h) => !byHand[h.id])) reviewAll(hands);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMatch, hands.length]);
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const shownHands = onlyMistakes ? hands.filter((h) => byHand[h.id]?.decisions.some((d) => d.verdict === 'mistake' || d.verdict === 'blunder' || d.verdict === 'inaccuracy')) : hands;
  // 코치 기록에서 결정을 눌렀을 때: 그 핸드의 n번째 결정으로 (seq가 바뀌면 재생 화면을 새로 열어 다시 이동)
  const [jump, setJump] = useState<{ handId: string; n: number; seq: number } | null>(null);
  const openFromLog = (id: string, n?: number) => {
    setHandId(id);
    setJump(n === undefined ? null : { handId: id, n, seq: (jump?.seq ?? 0) + 1 });
  };
  // 오른쪽 열: 이 게임의 코치 기록(기본) / 이 핸드의 행동 기록
  const [sideTab, setSideTab] = useState<'coach' | 'log'>('coach');

  if (error) return <div className="panel">기록을 읽지 못했습니다: {error}</div>;
  if (!data) return <div className="panel muted">불러오는 중…</div>;
  if (matches.length === 0) return <div className="panel placeholder">아직 기록된 게임이 없습니다. 테이블에서 한 핸드 이상 플레이하면 여기서 다시 볼 수 있습니다.</div>;

  return (
    <div className="replay">
      <aside className="replay-side">
        <section className="panel">
          <header className="panel-head"><h2>게임</h2></header>
          <div className="pick-list">
            {matches.map((m) => (
              <button key={m.id} className={m.id === currentMatch ? 'on' : ''} onClick={() => { setMatchId(m.id); setHandId(null); }}>
                <span>{fmtDate(m.startedAt)}</span>
                <span className={`res res-${m.result}`}>{RESULT_TEXT[m.result]}</span>
                <span className="muted">
                  {m.difficulty === 'human' ? (m.players ? `🌐 ${m.players.length}인 테이블` : `vs ${m.opponentName ?? '사람'}`) : DIFFICULTY[m.difficulty].label} · {m.handsPlayed}핸드
                </span>
              </button>
            ))}
          </div>
        </section>
        <section className="panel">
          <header className="panel-head">
            <h2>핸드</h2>
            <label className="check small" title="부정확·실수·블런더가 있는 핸드만">
              <input type="checkbox" checked={onlyMistakes} onChange={(e) => setOnlyMistakes(e.target.checked)} /> 실수만
            </label>
          </header>
          <div className="pick-list hands">
            {shownHands.map((h) => {
              const rv = byHand[h.id];
              return (
                <button key={h.id} className={h.id === rec?.id ? 'on' : ''} onClick={() => setHandId(h.id)}>
                  <span>#{h.handNo}</span>
                  <span>{h.startingHand}</span>
                  <span className={h.result.playerDelta >= 0 ? 'pos' : 'neg'}>
                    {h.result.playerDelta >= 0 ? '+' : '−'}
                    {won(Math.abs(h.result.playerDelta))}
                  </span>
                  <span className="hand-verdicts">
                    {rv ? (
                      <>
                        {rv.score !== null && <b className="hand-score">{rv.score}점</b>}
                        {rv.decisions.map((d) => (
                          <VerdictChip key={d.actionIndex} verdict={d.verdict} iconOnly />
                        ))}
                        {rv.decisions.length === 0 && <span className="muted">결정 없음</span>}
                      </>
                    ) : (
                      <span className="muted">평가 중…</span>
                    )}
                  </span>
                </button>
              );
            })}
            {onlyMistakes && shownHands.length === 0 && <div className="muted small">실수가 있는 핸드가 없습니다 👏</div>}
          </div>
        </section>
      </aside>
      {rec ? (
        <div className="replay-body">
          {isMulti(rec) ? (
            <MultiHandPlayer key={`${rec.id}-${jump?.seq ?? 0}`} rec={rec} active={active} autoGuide={rec.id === autoGuideId} startDecision={jump?.handId === rec.id ? jump.n : undefined} />
          ) : (
            <HandPlayer key={`${rec.id}-${jump?.seq ?? 0}`} rec={rec} active={active} autoGuide={rec.id === autoGuideId} startDecision={jump?.handId === rec.id ? jump.n : undefined} />
          )}
          <aside className="replay-aside">
            <div className="segmented" role="tablist" aria-label="오른쪽 패널">
              <button type="button" role="tab" aria-selected={sideTab === 'coach'} className={sideTab === 'coach' ? 'on' : ''} onClick={() => setSideTab('coach')}>
                🧠 코치 기록
              </button>
              <button type="button" role="tab" aria-selected={sideTab === 'log'} className={sideTab === 'log' ? 'on' : ''} onClick={() => setSideTab('log')}>
                📜 핸드 기록
              </button>
            </div>
            {sideTab === 'coach' ? <MatchCoachLog hands={shownHands} byHand={byHand} onOpen={openFromLog} currentId={rec.id} /> : <ReplayLog rec={rec} />}
          </aside>
        </div>
      ) : (
        <div className="panel muted">핸드를 고르세요</div>
      )}
    </div>
  );
}

/** 전체 행동 로그 (재생 위치와 무관하게 핸드 전체) */
export function ReplayLog({ rec }: { rec: AnyHandRecord }) {
  const full = useMemo(
    () =>
      isMulti(rec)
        ? expandMultiEvents(rec.events).reduce(applyMultiStep, initialMultiVisual(rec.n, rec.stacksStart)).log
        : expandEvents(rec.events, { revealOpponent: true }).reduce(applyStep, initialVisual(rec.stacksStart)).log,
    [rec],
  );
  const names = isMulti(rec) ? rec.names : null;
  return <ActionLog log={full} title="핸드 전체 기록" who={names ? (s) => (s === 0 ? '나' : shortName(names[s] ?? '?')) : undefined} />;
}

/** 기록에 쓸 짧은 이름: 이모지가 반으로 잘리지 않게 글자 단위로 6자까지 ("🤖 보통 1"은 그대로) */
function shortName(name: string): string {
  const chars = Array.from(name);
  return chars.length <= 6 ? name : `${chars.slice(0, 5).join('')}…`;
}
