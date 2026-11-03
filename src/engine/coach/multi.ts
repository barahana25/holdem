import { DIFFICULTY, equityVsRanges, estimateRangeTop, equityWhenCalled, evCall, evRaise, foldProb, handPercentile } from '../ai';
import { clamp } from '../ai/math';
import { monteCarloEquity } from '../equity';
import type { Action, LoggedAction } from '../game';
import {
  applyMultiAction,
  createMultiMatch,
  leaveMulti,
  type MLoggedAction,
  type MMatchState,
  multiDeckFromRecord,
  type MultiHandRecord,
  type MView,
  startMultiHand,
  toMultiView,
} from '../multi';
import { createRng } from '../rng';
import { judgeDecision, OVERBET_LIMIT, type ReviewOptions, summarizeHand } from './review';
import type { DecisionReview, HandReview, OptionReview } from './types';

// 다인원 코치 (D-037): 1대1 코치와 같은 판정(judgeDecision)을 쓰되, 후보 EV를 다인원으로 근사한다.
//  - 승률: 남은 상대마다 행동으로 레인지를 좁혀, 가장 강한 상대를 이길 확률
//  - 베팅이 통과할 확률: 모든 상대가 접을 확률 = 상대별 폴드 확률의 곱
//  - 콜을 받으면: 한 명이 콜한다고 보고 1대1과 같은 공식
// 화면에 "👥 n명 · 근사"로 표시한다.

const P = DIFFICULTY.hard;
const SAMPLES = 3000;

const isAggr = (k: MLoggedAction['kind']) => k === 'bet' || k === 'raise';
const toAction = (a: MLoggedAction): Action => (isAggr(a.kind) ? { type: 'raise', to: a.to } : { type: a.kind as 'fold' | 'check' | 'call' });
const asMine = (a: MLoggedAction): LoggedAction => ({ ...a, seat: 0 });

export function reviewMultiDecision(view: MView, taken: MLoggedAction, actionIndex: number, seed: string, opts: ReviewOptions = {}): DecisionReview {
  const rng = createRng(seed);
  const legal = view.legal!;
  const opps = view.inHand.map((_, s) => s).filter((s) => s !== view.seat && view.inHand[s] && !view.folded[s]);
  const k = opps.length;
  const tops = opps.map((s) => estimateRangeTop(view.log, s));
  const equity = equityVsRanges(view.hole, view.board, tops, opts.samples ?? SAMPLES, rng);
  const pot = view.pot + view.bets.reduce((a, b) => a + b, 0);
  const call = legal.callAmount;
  const bb = view.bb;
  const myBet = view.bets[view.seat]!;
  const bet = Math.max(...view.bets);
  const potAfterCall = pot + (bet - myBet);
  // 상대마다: 이번 스트리트에 이미 공격했으면 잘 접지 않는다 (1대1 코치와 같은 보정)
  const kFolds = opps.map((s) => 0.55 ** view.log.filter((a) => a.seat === s && a.street === view.street && isAggr(a.kind)).length);
  const oppStack = Math.max(0, ...opps.map((s) => view.stacks[s]! + view.bets[s]!));

  const raiseEVof = (to: number) => {
    const myAdd = to - myBet;
    const oppCall = Math.max(0, Math.min(to, oppStack) - bet);
    const oppOdds = oppCall / (pot + myAdd + oppCall || 1);
    const allFold = kFolds.reduce((p, kf) => p * foldProb(oppOdds, kf), 1);
    return evRaise({ foldProb: allFold, equityWhenCalled: equityWhenCalled(equity, oppOdds), pot, myAdd, oppCall });
  };

  // 리레이즈 문턱: 프리플랍은 핸드 백분위, 이후는 승률 (상대가 많을수록 승률 기준을 낮춘다)
  const raises = view.log.filter((a) => a.street === view.street && isAggr(a.kind)).length;
  let raiseAllowed = legal.canRaise;
  if (raiseAllowed && raises >= 1) {
    raiseAllowed =
      view.street === 'preflop'
        ? handPercentile(view.hole[0]!, view.hole[1]!) >= P.reraiseTop[raises >= 2 ? 1 : 0]
        : equity >= Math.max(0.35, P.postflopReraiseEquity - 0.1 * (k - 1));
  }
  const myStackTotal = view.stacks[view.seat]! + myBet;
  const oversized = (to: number) => to - myBet > OVERBET_LIMIT * potAfterCall;
  const spr = Math.min(view.stacks[view.seat]!, oppStack) / Math.max(potAfterCall, 1);

  const options: OptionReview[] = [];
  if (legal.canFold) options.push({ label: '폴드', action: { type: 'fold' }, ev: 0, gated: false });
  if (legal.canCheck) options.push({ label: '체크', action: { type: 'check' }, ev: equity * pot, gated: false });
  if (legal.canCall) options.push({ label: `콜 ${call.toLocaleString()}`, action: { type: 'call' }, ev: evCall(equity, pot, call), gated: false });
  if (legal.canRaise) {
    const min = legal.minRaiseTo!;
    const max = legal.maxRaiseTo!;
    const targets = new Set<number>();
    if (view.street === 'preflop' && bet === bb) {
      // 오픈: 3BB + 먼저 들어온 사람(림프)마다 1BB
      const limpers = view.log.filter((a) => a.street === 'preflop' && a.kind === 'call').length;
      targets.add((3 + limpers) * bb);
    } else if (view.street === 'preflop') targets.add(bet * 3);
    else for (const f of [0.5, 0.75, 1]) targets.add(Math.round(bet + f * potAfterCall));
    if (spr <= 4) targets.add(max);
    const tos = [...targets].map((t) => clamp(Math.round(t / (bb / 2)) * (bb / 2), min, max));
    for (const to of [...new Set(tos)].sort((a, b) => a - b)) {
      const allIn = to === max;
      options.push({
        label: `${allIn ? '올인' : legal.isBet ? '베팅' : '레이즈'} ${to.toLocaleString()}`,
        action: allIn ? { type: 'allin' } : { type: 'raise', to },
        ev: raiseEVof(to),
        gated: !raiseAllowed || (allIn && oversized(myStackTotal)),
      });
    }
  }

  const takenAction = toAction(taken);
  const match = options.find((o) => (taken.allIn && isAggr(taken.kind) ? o.action.type === 'allin' : JSON.stringify(o.action) === JSON.stringify(takenAction)));
  let evTaken: number;
  if (match) evTaken = match.ev;
  else if (takenAction.type === 'raise') evTaken = raiseEVof(taken.to);
  else if (takenAction.type === 'call') evTaken = evCall(equity, pot, call);
  else if (takenAction.type === 'check') evTaken = equity * pot;
  else evTaken = 0;

  let caveat: string | null = null;
  if (isAggr(taken.kind) && taken.allIn && oversized(taken.to)) {
    const x = (taken.to - myBet) / potAfterCall;
    caveat = `⚠️ 팟 ${x > 9 ? '10배+' : `${x.toFixed(1)}배`} 올인 — 평가 불가 · 팟 크기 베팅 권장`;
  } else if (isAggr(taken.kind) && taken.allIn && !match && spr > 4) {
    caveat = `⚠️ SPR ${spr.toFixed(1)} 올인 — 작은 베팅으로 충분`;
  } else if (isAggr(taken.kind) && !raiseAllowed && raises >= 1) {
    caveat = view.street === 'preflop' ? `⚠️ 리레이즈는 상위 ${((1 - P.reraiseTop[0]) * 100).toFixed(0)}% 핸드만` : `⚠️ 다인원 리레이즈는 강한 패로만 (지금 ${(equity * 100).toFixed(0)}%)`;
  }

  return judgeDecision({
    actionIndex,
    taken: asMine(taken),
    street: view.street,
    hole: view.hole,
    board: view.board,
    equity,
    rangeTop: tops.length ? Math.min(...tops) : 1,
    pot,
    call,
    bb,
    options,
    evTaken,
    caveat,
    oppAhead: null,
    equityVsRandom: () => monteCarloEquity({ hero: view.hole, board: view.board, opponents: Math.max(1, k), seed: `${seed}/vr`, iterations: 1500 }).equity,
    situationPrefix: k > 1 ? `👥 ${k}명 · 근사` : undefined,
  });
}

/** 다인원 핸드 평가: 기록(내 시점)으로 핸드를 다시 돌려 내 차례마다 평가한다 */
export function reviewMultiHand(rec: MultiHandRecord, opts: ReviewOptions = {}): HandReview {
  const deck = multiDeckFromRecord(rec);
  let m: MMatchState = createMultiMatch({ startingStack: rec.stacksStart[0]!, blindLevels: [[rec.blinds.sb, rec.blinds.bb]], handsPerLevel: null }, 'coach', rec.n, {
    stacks: rec.stacksStart,
    firstButton: rec.button,
    deckFor: () => deck,
  });
  // 이번 핸드에 없던 좌석은 탈락 처리 (버튼·블라인드 위치가 기록과 같아지도록)
  m = { ...m, out: rec.inHand.map((x) => !x) };
  m = startMultiHand(m).state;
  const decisions: DecisionReview[] = [];
  rec.actions.forEach((a, i) => {
    const h = m.hand;
    if (!h || h.result) return;
    if (a.seat === 0 && h.toAct === 0) decisions.push(reviewMultiDecision(toMultiView(m, 0), a, i, `coach/${rec.id}/${i}`, opts));
    // 나간 사람의 폴드는 차례가 아닐 때 기록된다 → 같은 방식(퇴장)으로 재현
    m = a.kind === 'fold' && h.toAct !== a.seat ? leaveMulti(m, a.seat).state : applyMultiAction(m, a.seat, toAction(a)).state;
  });
  return summarizeHand(rec.id, rec.handNo, rec.startedAt, decisions);
}
