import { allInReasonable, buildOptions, DIFFICULTY, equityVsRange, estimateRangeTop, potOdds, raiseEV } from '../ai';
import { type Card, formatCards, parseCards } from '../cards';
import { monteCarloEquity } from '../equity';
import { evaluate } from '../evaluator';
import { type Action, applyAction, createMatch, type LoggedAction, type MatchState, type PlayerView, startHand, type Street, toPlayerView } from '../game';
import { deckFromRecord, type HandRecord } from '../records';
import { createRng } from '../rng';
import type { DecisionReview, HandReview, MistakeTag, OptionReview, Verdict } from './types';

// 한 핸드 평가: 기록을 다시 돌리며 사람(좌석 0)이 행동한 시점의 PlayerView를 복원하고,
// 어려움 AI와 같은 모델(레인지 승률 + 1단계 EV)로 선택과 최선을 비교한다.
// 상대 카드는 판정에 쓰지 않는다 — 사람이 그 시점에 알 수 있던 정보만으로 평가한다 (D-028)

/** 평가 방식이 바뀌면 올려서 캐시를 무효화한다 */
export const COACH_VERSION = 1;

export interface ReviewOptions {
  /** 승률 추정 몬테카를로 시행 수 */
  samples?: number;
}

const P = DIFFICULTY.hard;
const COACH_SAMPLES = 4000;
/** 이 배수(팟 대비 추가 금액)를 넘는 올인은 권하지 않는다 */
export const OVERBET_LIMIT = 2;
/** 기본 상대 폴드 성향 (학습 전 AI 사전분포와 같다) */
const K_FOLD_BASE = 1;

const STREET_KO = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운' } as const;
const VERDICT_WORD: Record<Verdict, string> = { brilliant: '탁월', best: '최선', excellent: '훌륭', good: '좋음', inaccuracy: '부정확', mistake: '실수', blunder: '블런더' };
/** 최선과 이 차이(BB) 이내면 같은 선택으로 본다 */
const BEST_EPS_BB = 0.02;

/**
 * 심각도: 손실을 BB와 팟 두 척도로 보고 더 나쁜 쪽을 택한다.
 * BB만 쓰면 블라인드가 작은 초반의 팟 사이즈 콜(팟의 30% 손실)이 "아쉬움"으로 묻힌다.
 * 2BB 손실 = 팟의 20% 손실 = 1.0 (실수 문턱)
 */
export const severityOf = (lossBB: number, lossPot: number) => Math.max(lossBB / 2, lossPot / 0.2);

/** 심각도 → 판정 (체스 복기식, D-031) */
export function verdictOf(severity: number, isBest: boolean, brilliant: boolean): Verdict {
  if (severity >= 2.5) return 'blunder';
  if (severity >= 1) return 'mistake';
  if (severity >= 0.25) return 'inaccuracy';
  if (brilliant) return 'brilliant';
  if (isBest) return 'best';
  if (severity < 0.1) return 'excellent';
  return 'good';
}

/** 결정 정확도: 심각도 0 → 100, 0.25 → 88, 1 → 61, 2.5 → 29 */
export const accuracyOf = (severity: number) => 100 * Math.exp(-0.5 * severity);

/**
 * 탁월: 최선이면서 겉보기와 다른 선택. 결과(이겼는지)가 아니라 결정의 성격으로 정한다.
 *  - 레인지를 읽은 폴드: 무작위 상대 기준 승률은 높은데(≥ 55%) 상대 레인지 기준으로는 팟 오즈에 못 미쳐 접음
 *  - 히어로 콜: 팟의 절반이 넘는 베팅을 팟 오즈를 간신히(8%p 이내) 넘기는 승률로 콜
 *  - +EV 블러핑: 승률 30% 미만인데 베팅·레이즈의 기대값이 가장 큼 (상대가 접을 가능성 덕분)
 *  - 얇은 밸류 베팅: 리버에서 승률 55~70%로 베팅·레이즈가 최선
 */
export function brilliantReason(a: {
  kind: LoggedAction['kind'];
  street: PlayerView['street'];
  equity: number;
  potOdds: number;
  callAmount: number;
  pot: number;
  /** 무작위 상대 기준 승률 (폴드일 때만 계산) */
  equityVsRandom: number | null;
}): string | null {
  const e = (x: number) => `${(x * 100).toFixed(0)}%`;
  if (a.kind === 'fold' && a.callAmount > 0 && a.equityVsRandom !== null && a.equityVsRandom >= 0.55 && a.equity < a.potOdds)
    return `레인지를 읽은 폴드 · 겉보기 ${e(a.equityVsRandom)} → 레인지 기준 ${e(a.equity)} < 오즈 ${e(a.potOdds)}`;
  // 히어로 콜은 플랍 이후만 (프리플랍 3BB 콜은 특별한 결정이 아니다)
  if (a.kind === 'call' && a.street !== 'preflop' && a.callAmount >= 0.5 * (a.pot - a.callAmount) && a.equity >= a.potOdds && a.equity < a.potOdds + 0.08)
    return `히어로 콜 · ${e(a.equity)} ≥ 오즈 ${e(a.potOdds)} 아슬아슬하게 통과`;
  if ((a.kind === 'bet' || a.kind === 'raise') && a.equity < 0.3)
    return `+EV 블러핑 · 승률 ${e(a.equity)}, 폴드 유도`;
  if ((a.kind === 'bet' || a.kind === 'raise') && a.street === 'river' && a.equity >= 0.55 && a.equity < 0.7)
    return `얇은 밸류 베팅 · 승률 ${e(a.equity)}`;
  return null;
}

function labelOf(a: LoggedAction): string {
  if (a.kind === 'fold') return '폴드';
  if (a.kind === 'check') return '체크';
  if (a.kind === 'call') return `콜 ${a.amount.toLocaleString()}${a.allIn ? ' (올인)' : ''}`;
  return `${a.allIn ? '올인' : a.kind === 'bet' ? '베팅' : '레이즈'} ${a.to.toLocaleString()}`;
}

function toAction(a: LoggedAction): Action {
  if (a.kind === 'bet' || a.kind === 'raise') return { type: 'raise', to: a.to };
  return { type: a.kind };
}

const isAggressive = (k: LoggedAction['kind']) => k === 'bet' || k === 'raise';

/** 선택과 최선의 조합으로 약점 범주를 정한다 */
export function classify(taken: LoggedAction, best: OptionReview, severity: number, equity: number): MistakeTag | null {
  if (severity < 0.25) return null;
  const bestKind = best.action.type;
  const bestAggr = bestKind === 'raise' || bestKind === 'allin';
  if (taken.kind === 'call' && bestKind === 'fold') return 'loose-call';
  if (taken.kind === 'fold') return 'tight-fold';
  if ((taken.kind === 'check' || taken.kind === 'call') && bestAggr) return 'passive';
  if (isAggressive(taken.kind) && !bestAggr) return equity < 0.5 ? 'aggressive' : 'sizing';
  if (isAggressive(taken.kind) && bestAggr) return 'sizing';
  // 콜이 최선인데 체크(불가능) 등 남는 경우
  return taken.kind === 'call' ? 'loose-call' : null;
}

type Partial_ = Omit<DecisionReview, 'note' | 'situation' | 'reasoning' | 'justification'>;

/** 칩 표기 (화면의 won과 같다). 엔진은 UI를 모르므로 여기서 따로 */
const chips = (x: number) => Math.round(x).toLocaleString('ko-KR');

function describe(d: Partial_): string {
  const e = `${(d.equity * 100).toFixed(0)}%`;
  const odds = `${(d.potOdds * 100).toFixed(0)}%`;
  const loss = chips(d.loss);
  if (d.caveat) return d.caveat;
  // 한 줄: 승률(과 오즈) → 최선 (+손실)
  const cmp = d.callAmount > 0 ? `승률 ${e} ${d.equity >= d.potOdds ? '≥' : '<'} 오즈 ${odds}` : `승률 ${e}`;
  switch (d.tag) {
    case 'loose-call':
      return `${cmp} → 폴드 (+${loss})`;
    case 'tight-fold':
      return `${cmp} → ${d.bestLabel} (+${loss})`;
    case 'passive':
      return `${cmp} → ${d.bestLabel} (+${loss})`;
    case 'aggressive':
      return `${cmp} → ${d.bestLabel} (+${loss})`;
    case 'sizing':
      return `${d.bestLabel.startsWith('콜') || d.bestLabel === '체크' || d.bestLabel === '폴드' ? cmp : '크기'} → ${d.bestLabel} (+${loss})`;
  }
  if (d.isBest) return `${cmp} → 최선`;
  return `${cmp} · 최선 ${d.bestLabel} (+${loss})`;
}

/** 한 시점의 사람 결정을 평가 */
export function reviewDecision(
  view: PlayerView,
  taken: LoggedAction,
  actionIndex: number,
  oppHole: readonly number[],
  seed: string,
  opts: ReviewOptions = {},
): DecisionReview {
  const rng = createRng(seed);
  const rangeTop = estimateRangeTop(view.log, 1);
  const equity = equityVsRange(view.hole, view.board, rangeTop, opts.samples ?? COACH_SAMPLES, rng);
  const pot = view.pot + view.bets[0] + view.bets[1];
  const call = view.legal!.callAmount;
  const bb = view.bb;
  // 이번 스트리트에 이미 공격한 상대는 잘 접지 않는다 (AI와 같은 보정)
  const oppAggr = view.log.filter((a) => a.seat === 1 && a.street === view.street && isAggressive(a.kind)).length;
  const kFold = K_FOLD_BASE * 0.55 ** oppAggr;

  const bet = Math.max(view.bets[0], view.bets[1]);
  const potAfterCall = pot + (bet - view.bets[0]);
  // 팟의 2배가 넘는 올인은 1단계 모델이 가격을 매기지 못한다(상대가 최소 15%는 콜한다고 가정해 넛의 거대 오버벳을 최선으로 뽑는다).
  // AI는 리버 넛에서 이런 올인을 후보로 두지만, 코치는 "권하는 선택"에서 뺀다 (D-028)
  const oversized = (to: number) => to - view.bets[0] > OVERBET_LIMIT * potAfterCall;
  const options: OptionReview[] = buildOptions(view, equity, kFold, P).map((o) => ({
    label: o.label,
    action: o.action,
    ev: o.ev,
    gated: o.gated || (o.action.type === 'allin' && oversized(view.stacks[0] + view.bets[0])),
  }));

  // 사람이 실제로 한 행동의 EV. 후보에 없는 금액이면 같은 공식으로 계산한다
  const takenAction = toAction(taken);
  const match = options.find((o) => (taken.allIn && isAggressive(taken.kind) ? o.action.type === 'allin' : JSON.stringify(o.action) === JSON.stringify(takenAction)));
  let evTaken: number;
  if (match) evTaken = match.ev;
  else if (takenAction.type === 'raise') evTaken = raiseEV(view, equity, taken.to, { pot, kFold });
  else if (takenAction.type === 'call') evTaken = equity * (pot + call) - call;
  else if (takenAction.type === 'check') evTaken = equity * pot;
  else evTaken = 0;

  // 모델이 과대평가하는 선택은 손실 대신 주의 문구를 남긴다 (D-025의 올인 문제)
  let caveat: string | null = null;
  if (isAggressive(taken.kind) && taken.allIn && oversized(taken.to)) {
    const x = (taken.to - view.bets[0]) / potAfterCall;
    caveat = `⚠️ 팟 ${x > 9 ? '10배+' : `${x.toFixed(1)}배`} 올인 — 평가 불가 · 팟 크기 베팅 권장`;
  } else if (isAggressive(taken.kind) && taken.allIn && !match && !allInReasonable(view, equity, potAfterCall)) {
    const spr = Math.min(view.stacks[0], view.stacks[1]) / Math.max(potAfterCall, 1);
    caveat = `⚠️ SPR ${spr.toFixed(1)} 올인 — 작은 베팅으로 충분`;
  } else if (isAggressive(taken.kind) && match?.gated) {
    caveat =
      view.street === 'preflop'
        ? `⚠️ 리레이즈는 상위 ${((1 - P.reraiseTop[0]) * 100).toFixed(0)}% 핸드만`
        : `⚠️ 리레이즈는 승률 ${(P.postflopReraiseEquity * 100).toFixed(0)}%+ (지금 ${(equity * 100).toFixed(0)}%)`;
  }

  const oppAhead = view.board.length >= 3 ? evaluate([...oppHole, ...view.board]) > evaluate([...view.hole, ...view.board]) : false;
  return judgeDecision({
    actionIndex,
    taken,
    street: view.street,
    hole: view.hole,
    board: view.board,
    equity,
    rangeTop,
    pot,
    call,
    bb,
    options,
    evTaken,
    caveat,
    oppAhead,
    // 폴드의 "겉보기 승률"만 추가로 계산한다 (무작위 상대, 1,500회)
    equityVsRandom: () => monteCarloEquity({ hero: view.hole, board: view.board, seed: `${seed}/vr`, iterations: 1500 }).equity,
  });
}

/** 결정 하나의 판정에 필요한 값 (1대1·다인원 공통) */
export interface JudgeInput {
  actionIndex: number;
  taken: LoggedAction;
  street: Street;
  hole: readonly Card[];
  board: readonly Card[];
  equity: number;
  rangeTop: number;
  pot: number;
  call: number;
  bb: number;
  options: OptionReview[];
  evTaken: number;
  caveat: string | null;
  oppAhead: boolean | null;
  /** 폴드가 최선일 때만 부른다 (탁월 판정용 겉보기 승률) */
  equityVsRandom: () => number;
  /** 상황 줄 앞에 붙일 표시 (다인원: "👥 3명 · 근사") */
  situationPrefix?: string;
}

/** 후보 EV와 선택한 행동의 EV로 손실·판정·태그·서술을 만든다 (D-028, D-031, D-033) */
export function judgeDecision(x: JudgeInput): DecisionReview {
  const { actionIndex, taken, street, hole, board, equity, rangeTop, pot, call, bb, options, evTaken, caveat, oppAhead } = x;
  const recommended = options.filter((o) => !o.gated);
  const best = recommended.reduce((a, b) => (b.ev > a.ev ? b : a), recommended[0]!);
  const loss = Math.max(0, best.ev - evTaken);
  const lossBB = loss / bb;
  const lossPot = loss / Math.max(pot, 1);
  let severity = severityOf(lossBB, lossPot);
  // 주의 문구가 붙은 선택: 모델이 매긴 EV를 믿지 않으므로 최소 '아쉬움' 수준으로 둔다
  if (caveat) severity = Math.max(severity, 0.25);

  const isBest = !caveat && best.ev - evTaken <= BEST_EPS_BB * bb;
  const odds = potOdds(pot, call);
  let brilliant: string | null = null;
  if (isBest) {
    const vr = taken.kind === 'fold' && board.length >= 3 ? x.equityVsRandom() : null;
    brilliant = brilliantReason({ kind: taken.kind, street, equity, potOdds: odds, callAmount: call, pot, equityVsRandom: vr });
  }
  const verdict = verdictOf(severity, isBest, brilliant !== null);
  const tag = caveat ? 'aggressive' : classify(taken, best, severity, equity);

  const partial: Partial_ = {
    actionIndex,
    street,
    taken,
    takenLabel: labelOf(taken),
    equity,
    rangeTop,
    potOdds: odds,
    callAmount: call,
    pot,
    bb,
    options,
    evTaken,
    evBest: best.ev,
    bestLabel: best.label,
    lossBB,
    loss,
    lossPot,
    severity,
    verdict,
    isBest,
    accuracy: accuracyOf(severity),
    tag,
    caveat,
    oppAhead,
  };
  // 복기 서술: 짧게, 기호와 숫자 위주 (D-033)
  const e = `${(equity * 100).toFixed(0)}%`;
  const o = `${(odds * 100).toFixed(0)}%`;
  const bestAggr = best.action.type === 'raise' || best.action.type === 'allin';
  const situation =
    `${x.situationPrefix ? `${x.situationPrefix}  ` : ''}🃏 ${formatCards(hole)}${board.length ? `  🂠 ${formatCards(board)}` : ''}  💰 ${pot.toLocaleString()}` +
    (call > 0 ? `  📥 콜 ${call.toLocaleString()}` : '');
  const rangeNote = rangeTop < 0.99 ? ` (레인지 상위 ${(rangeTop * 100).toFixed(0)}%)` : '';
  const reasoning =
    (call > 0 ? `📈 ${e}${rangeNote} ${equity >= odds ? '≥' : '<'} 오즈 ${o} → 콜 ${equity >= odds ? '이득' : '손해'}` : `📈 ${e}${rangeNote}`) +
    `  ·  ✅ 최선 ${best.label}${bestAggr ? ' (폴드 유도 + 가치)' : ''}`;
  const justification = brilliant
    ? `💎 ${brilliant}`
    : isBest
      ? '✅ 정당한 선택'
      : caveat
        ? caveat
        : `❌ ${labelOf(taken)} → ${best.label} (+${chips(loss)}, ${VERDICT_WORD[verdict]})`;
  return { ...partial, note: brilliant ?? describe(partial), situation, reasoning, justification };
}

/** 결정 목록 → 핸드 평가 (점수·정확도·한 줄 요약) */
export function summarizeHand(handId: string, handNo: number, startedAt: number, decisions: DecisionReview[]): HandReview {
  const lossBB = decisions.reduce((s, d) => s + d.lossBB, 0);
  const loss = decisions.reduce((s, d) => s + d.loss, 0);
  const severity = decisions.reduce((s, d) => s + d.severity, 0);
  const worst = decisions.reduce<DecisionReview | null>((w, d) => (d.severity > (w?.severity ?? 0) ? d : w), null);
  const score = decisions.length ? scoreOf(severity) : null;
  const accuracy = decisions.length ? decisions.reduce((s, d) => s + d.accuracy, 0) / decisions.length : null;
  let headline: string;
  if (!decisions.length) headline = '결정 없음';
  else if (worst && worst.severity >= 0.25) headline = `${STREET_KO[worst.street]} ${worst.takenLabel} · ${VERDICT_WORD[worst.verdict]} −${chips(worst.loss)}`;
  else {
    const star = decisions.find((d) => d.verdict === 'brilliant') ?? decisions.find((d) => d.verdict === 'best' && d.taken.kind !== 'check');
    headline = star ? `${STREET_KO[star.street]} ${star.takenLabel} · ${VERDICT_WORD[star.verdict]}` : '모두 최선에 가까움 ✅';
  }
  return { handId, handNo, startedAt, decisions, lossBB, loss, severity, score, accuracy, worst, headline };
}

/** 핸드 점수: 100에서 결정별 심각도 합 × 15를 뺀다. 실수(1.0) 하나 = 85점, 큰 실수(2.5) = 63점 */
export const SCORE_PER_SEVERITY = 15;
export const scoreOf = (severity: number) => Math.round(Math.max(0, Math.min(100, 100 - severity * SCORE_PER_SEVERITY)));

export function reviewHand(rec: HandRecord, opts: ReviewOptions = {}): HandReview {
  // replayHand(records.ts)처럼 재구성하되, 사람 행동 직전의 상태가 필요해서 직접 돈다.
  // 덱은 시드가 아니라 기록된 카드로 복원한다 (덱을 고정한 기록·다른 엔진 버전의 기록도 평가 가능)
  const deck = deckFromRecord(rec);
  let m: MatchState = createMatch(
    { startingStack: rec.stacksStart[0], blindLevels: [[rec.blinds.sb, rec.blinds.bb]], handsPerLevel: null },
    'coach',
    { stacks: rec.stacksStart, firstDealer: rec.dealer, deckFor: () => deck },
  );
  m = startHand(m).state;
  const oppHole = parseCards(rec.hole[1].join(' '));
  const decisions: DecisionReview[] = [];
  rec.actions.forEach((a, i) => {
    if (a.seat === 0 && m.hand && !m.hand.result && m.hand.toAct === 0) {
      decisions.push(reviewDecision(toPlayerView(m, 0), a, i, oppHole, `coach/${rec.seed}/${i}`, opts));
    }
    m = applyAction(m, a.seat, toAction(a)).state;
  });

  return summarizeHand(rec.id, rec.handNo, rec.startedAt, decisions);
}
