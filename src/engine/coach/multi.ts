import { buildMultiOptions, DIFFICULTY, evCall, multiEquity } from '../ai';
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
import { judgeDecision, type ReviewOptions, summarizeHand } from './review';
import type { DecisionReview, HandReview } from './types';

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
  const { equity, tops } = multiEquity(view, opts.samples ?? SAMPLES, rng, true);
  const { options, k, pot, call, bb, myBet, potAfterCall, spr, raises, raiseAllowed, raiseEVof, oversized } = buildMultiOptions(view, equity, P);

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
