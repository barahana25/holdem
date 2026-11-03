import { useEffect, useMemo, useState } from 'react';
import { DIFFICULTY } from '../../engine/ai';
import { formatCards, parseCards } from '../../engine/cards';
import { type HandRecord, replayHand, sameOutcome } from '../../engine/records';
import { useCoach } from '../../store/coachStore';
import { useNav } from '../../store/navStore';
import { scaled, useSettings } from '../../store/settingsStore';
import { CoachNote, ReviewGuide } from '../components/CoachPanel';
import { ActionLog } from '../components/ActionLog';
import { Table } from '../components/Table';
import { applyStep, expandEvents, initialVisual, stepDuration, type VisualState } from '../director/visual';
import { pct, STREET_NAME, won } from '../format';
import { playSounds } from '../sound/player';
import { soundsForStep } from '../sound/sounds';
import { useHotkeys } from '../hooks/useHotkeys';
import { useRecords } from '../hooks/useRecords';

// 지난 핸드를 한 단계씩 다시 보기. 저장된 이벤트를 게임과 같은 연출 감독으로 재생한다 (D-016)

const RESULT_TEXT = { win: '승리', loss: '패배', abandoned: '중단', 'in-progress': '진행 중' } as const;
const fmtDate = (ts: number) => new Date(ts).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function HandPlayer({ rec, active, autoGuide = false }: { rec: HandRecord; active: boolean; autoGuide?: boolean }) {
  const [reveal, setReveal] = useState(true);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  // 안내 복기 (D-032): 처음부터 재생하다 내 결정 직전에 멈추고 정당성을 설명한다
  const [guided, setGuided] = useState(false);
  const [stopAt, setStopAt] = useState<number | null>(null);
  const speed = useSettings((s) => s.animSpeed);
  const sound = useSettings((s) => s.sound);

  const steps = useMemo(() => expandEvents(rec.events, { revealOpponent: reveal }), [rec, reveal]);
  // 각 단계까지 적용한 화면 상태를 미리 만들어 둔다 (앞뒤로 자유롭게 이동)
  const states = useMemo(() => {
    const out: VisualState[] = [initialVisual(rec.stacksStart)];
    for (const s of steps) out.push(applyStep(out.at(-1)!, s));
    return out;
  }, [steps, rec]);
  const verified = useMemo(() => sameOutcome(replayHand(rec), rec.events), [rec]);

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
      if (sound) playSounds(soundsForStep(steps[index]!, states[index]!, states[index + 1]!));
      setIndex((i) => i + 1);
    }, Math.max(scaled(stepDuration(steps[index]!), speed || 1), 60));
    return () => clearTimeout(t);
  }, [playing, index, states, steps, speed, sound, stopAt]);

  const last = states.length - 1;
  const go = (i: number) => {
    setPlaying(false);
    setIndex(Math.max(0, Math.min(last, i)));
  };
  // 다음 스트리트(또는 끝)로 건너뛰기
  const nextStreet = () => {
    const j = steps.findIndex((s, k) => k >= index && s.kind === 'engine' && (s.event.t === 'street' || s.event.t === 'showdown' || s.event.t === 'award'));
    go(j >= 0 ? j + 1 : last);
  };

  // 지금 단계까지 적용된 사람 행동 중 마지막 것의 코치 평가
  const review = useCoach((s) => s.byHand[rec.id]);
  const reviewAll = useCoach((s) => s.reviewAll);
  useEffect(() => {
    if (!review) reviewAll([rec]);
  }, [rec, review, reviewAll]);
  // 내 행동 단계의 위치 (n번째 결정 ↔ steps[humanSteps[n]]). 그 직전 장면으로 가면 "이 자리에서" 비교를 보인다
  const humanSteps = useMemo(() => steps.flatMap((s, k) => (s.kind === 'engine' && s.event.t === 'action' && s.event.seat === 0 ? [k] : [])), [steps]);
  const atDecision = humanSteps.indexOf(index);
  const applied = humanSteps.filter((k) => k < index).length;
  const mode: 'before' | 'after' | null = atDecision >= 0 ? 'before' : applied > 0 ? 'after' : null;
  const decision = mode === 'before' ? review?.decisions[atDecision] ?? null : mode === 'after' ? review?.decisions[applied - 1] ?? null : null;
  const jumpDecision = (n: number) => humanSteps[n] !== undefined && go(humanSteps[n]!);
  const prevDecision = () => jumpDecision(atDecision >= 0 ? atDecision - 1 : applied - 1);
  const nextDecision = () => jumpDecision(atDecision >= 0 ? atDecision + 1 : applied);

  /** 안내 복기: 다음 내 결정(없으면 끝)까지 재생 */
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
    const n = atDecision >= 0 ? atDecision + 1 : applied;
    playUntil(humanSteps[n] ?? last);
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

  useHotkeys(
    {
      ArrowRight: () => go(index + 1),
      ArrowLeft: () => go(index - 1),
      ArrowUp: prevDecision,
      ArrowDown: nextDecision,
      ' ': () => (guided ? guideNext() : index >= last ? (go(0), setPlaying(true)) : setPlaying((p) => !p)),
      Home: () => go(0),
      End: () => go(last),
    },
    active,
  );

  const v = states[index]!;
  const eq = rec.equity.find((e) => e.street === v.street);
  const r = rec.result;


  return (
    <div className="replay-main">
      <div className="replay-head">
        <div>
          <b>핸드 #{rec.handNo}</b> · 블라인드 {won(rec.blinds.sb)}/{won(rec.blinds.bb)} · 나 {formatCards(parseCards(rec.hole[0].join(' ')))} vs AI {formatCards(parseCards(rec.hole[1].join(' ')))}
        </div>
        <span className={`tag ${verified ? 'ok' : 'warn'}`} title="저장된 시드와 행동으로 현재 엔진을 다시 돌려 같은 결과가 나오는지 확인">
          {verified ? '결정론 검증 통과' : '현재 엔진과 결과 다름'}
        </span>
      </div>
      <Table visual={v} turn={null} />
      <div className="replay-controls">
        <button className={`btn${guided ? '' : ' primary'}`} onClick={guided ? exitGuide : startGuide} disabled={!humanSteps.length} title="처음부터 내 결정을 하나씩 따라가며 정당성을 설명">
          {guided ? '복기 끝내기' : '복기 시작'}
        </button>
        <button className="btn" onClick={() => go(0)} title="처음 (Home)">⏮</button>
        <button className="btn" onClick={() => go(index - 1)} title="이전 (←)">◀</button>
        <button className="btn" onClick={() => (setStopAt(null), index >= last ? (go(0), setPlaying(true)) : setPlaying((p) => !p))} title="재생/정지 (Space)">
          {playing ? '정지' : '재생'}
        </button>
        <button className="btn" onClick={() => go(index + 1)} title="다음 (→)">▶</button>
        <button className="btn" onClick={nextStreet} title="다음 스트리트">⏭</button>
        <button className="btn" onClick={prevDecision} disabled={!humanSteps.length} title="이전 내 결정 (↑)">◀ 결정</button>
        <button className="btn" onClick={nextDecision} disabled={!humanSteps.length} title="다음 내 결정 (↓)">결정 ▶</button>
        <input type="range" min={0} max={last} value={index} onChange={(e) => go(Number(e.target.value))} aria-label="재생 위치" />
        <span className="muted small">{index} / {last}</span>
        <label className="check">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> 상대 카드 공개
        </label>
      </div>
      <div className="replay-facts">
        <span>
          {STREET_NAME[v.street]} 당시 내 승률:{' '}
          {eq ? `${pct(eq.win + eq.tie / 2)} (${eq.exact ? '정확' : `몬테카를로 ${eq.n.toLocaleString()}회`})` : '기록 없음'}
        </span>
        <span>프리플랍 이론 승률 {pct(rec.preflopEquity)} ({rec.startingHand})</span>
        <span>
          결과: {r.winner === 'split' ? '무승부' : r.winner === 0 ? '승리' : '패배'} ({r.endedBy === 'fold' ? '폴드' : '쇼다운'}) ·{' '}
          <b className={r.playerDelta >= 0 ? 'pos' : 'neg'}>{r.playerDelta >= 0 ? '+' : '−'}{won(Math.abs(r.playerDelta))}</b>
        </span>
        {r.descriptions && <span>나 {r.descriptions[0]} · AI {r.descriptions[1]}</span>}
      </div>
      {guided ? (
        <ReviewGuide
          review={review}
          decision={mode === 'before' ? decision : null}
          n={atDecision >= 0 ? atDecision : applied}
          atEnd={index >= last}
          playing={playing}
          onNext={guideNext}
          onRestart={startGuide}
          onExit={exitGuide}
        />
      ) : (
        review && review.decisions.length > 0 && <CoachNote review={review} decision={decision} mode={mode} onJump={jumpDecision} />
      )}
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
  useEffect(() => {
    if (!wanted || !data) return;
    const h = data.hands.find((x) => x.id === wanted);
    if (h) {
      setMatchId(h.matchId);
      setHandId(h.id);
      setAutoGuideId(h.id);
    }
    useNav.setState({ replayHandId: null });
  }, [wanted, data]);

  const matches = useMemo(() => [...(data?.matches ?? [])].reverse(), [data]);
  const currentMatch = matchId ?? matches[0]?.id ?? null;
  const hands = useMemo(() => (data?.hands ?? []).filter((h) => h.matchId === currentMatch).sort((a, b) => a.handNo - b.handNo), [data, currentMatch]);
  const rec = hands.find((h) => h.id === handId) ?? hands.at(-1) ?? null;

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
                <span className="muted">{m.difficulty === 'human' ? `vs ${m.opponentName ?? '사람'}` : DIFFICULTY[m.difficulty].label} · {m.handsPlayed}핸드</span>
              </button>
            ))}
          </div>
        </section>
        <section className="panel">
          <header className="panel-head"><h2>핸드</h2></header>
          <div className="pick-list hands">
            {hands.map((h) => (
              <button key={h.id} className={h.id === rec?.id ? 'on' : ''} onClick={() => setHandId(h.id)}>
                <span>#{h.handNo}</span>
                <span>{h.startingHand}</span>
                <span className={h.result.playerDelta >= 0 ? 'pos' : 'neg'}>
                  {h.result.playerDelta >= 0 ? '+' : '−'}{won(Math.abs(h.result.playerDelta))}
                </span>
              </button>
            ))}
          </div>
        </section>
      </aside>
      {rec ? (
        <div className="replay-body">
          <HandPlayer key={rec.id} rec={rec} active={active} autoGuide={rec.id === autoGuideId} />
          <ReplayLog rec={rec} />
        </div>
      ) : (
        <div className="panel muted">핸드를 고르세요</div>
      )}
    </div>
  );
}

/** 전체 행동 로그 (재생 위치와 무관하게 핸드 전체) */
function ReplayLog({ rec }: { rec: HandRecord }) {
  const full = useMemo(() => expandEvents(rec.events, { revealOpponent: true }).reduce(applyStep, initialVisual(rec.stacksStart)).log, [rec]);
  return <ActionLog log={full} title="핸드 전체 기록" />;
}
