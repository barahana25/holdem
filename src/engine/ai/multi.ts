import { MonteCarlo } from '../equity';
import type { Action, MLoggedAction, MView } from '../multi';
import { createRng, deriveSeed, type Rng } from '../rng';
import { equityWhenCalled, foldProb } from './candidates';
import { DIFFICULTY, type DifficultyParams } from './difficulty';
import { clamp, evCall, evRaise, gaussian, sampleIndex, softmax } from './math';
import { equityVsRanges, estimateRangeTop, handPercentile } from './range';
import type { Difficulty } from './types';
import { createMultiMaster } from './multiMaster';

// 다인원 후보 행동·기대값 (D-037, D-040). 다인원 코치와 온라인 빈자리 AI 봇이 같은 모델을 쓴다.
//  - 베팅이 통과할 확률 = 상대별 폴드 확률의 곱
//  - 콜을 받으면 한 명이 콜한다고 보고 1대1과 같은 공식
//  - 리레이즈 문턱: 프리플랍은 핸드 백분위, 이후는 승률 (상대가 많을수록 승률 기준을 낮춘다)

/** 팟의 이 배수를 넘는 올인은 권하지 않는다 (코치와 같은 값) */
export const MULTI_OVERBET_LIMIT = 2;

export interface MOption {
  label: string;
  action: Action;
  ev: number;
  /** 문턱에 걸린 후보 (권하지 않음) */
  gated: boolean;
}

export const isAggressiveKind = (k: MLoggedAction['kind']) => k === 'bet' || k === 'raise';

/** 남은 상대 좌석과 각자의 레인지(상위 몇 %) */
export function multiOpponents(view: MView): { opps: number[]; tops: number[] } {
  const opps = view.inHand.map((_, s) => s).filter((s) => s !== view.seat && view.inHand[s] && !view.folded[s]);
  return { opps, tops: opps.map((s) => estimateRangeTop(view.log, s)) };
}

export function buildMultiOptions(view: MView, equity: number, P: DifficultyParams = DIFFICULTY.hard) {
  const legal = view.legal!;
  const { opps } = multiOpponents(view);
  const k = opps.length;
  const pot = view.pot + view.bets.reduce((a, b) => a + b, 0);
  const call = legal.callAmount;
  const bb = view.bb;
  const myBet = view.bets[view.seat]!;
  const bet = Math.max(...view.bets);
  const potAfterCall = pot + (bet - myBet);
  // 상대마다: 이번 스트리트에 이미 공격했으면 잘 접지 않는다 (1대1과 같은 보정)
  const kFolds = opps.map((s) => 0.55 ** view.log.filter((a) => a.seat === s && a.street === view.street && isAggressiveKind(a.kind)).length);
  const oppStack = Math.max(0, ...opps.map((s) => view.stacks[s]! + view.bets[s]!));

  const raiseEVof = (to: number) => {
    const myAdd = to - myBet;
    const oppCall = Math.max(0, Math.min(to, oppStack) - bet);
    const oppOdds = oppCall / (pot + myAdd + oppCall || 1);
    const allFold = kFolds.reduce((p, kf) => p * foldProb(oppOdds, kf), 1);
    return evRaise({ foldProb: allFold, equityWhenCalled: equityWhenCalled(equity, oppOdds), pot, myAdd, oppCall });
  };

  const raises = view.log.filter((a) => a.street === view.street && isAggressiveKind(a.kind)).length;
  let raiseAllowed = legal.canRaise;
  if (raiseAllowed && raises >= 1) {
    raiseAllowed =
      view.street === 'preflop'
        ? handPercentile(view.hole[0]!, view.hole[1]!) >= P.reraiseTop[raises >= 2 ? 1 : 0]
        : equity >= Math.max(0.35, P.postflopReraiseEquity - 0.1 * (k - 1));
  }
  const myStackTotal = view.stacks[view.seat]! + myBet;
  const oversized = (to: number) => to - myBet > MULTI_OVERBET_LIMIT * potAfterCall;
  const spr = Math.min(view.stacks[view.seat]!, oppStack) / Math.max(potAfterCall, 1);

  const options: MOption[] = [];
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
    if (spr <= 4 && P.considerAllIn) targets.add(max);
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
  return { options, k, pot, call, bb, myBet, potAfterCall, spr, raises, raiseAllowed, raiseEVof, oversized };
}

/** 다인원 승률 추정: 레인지를 쓰는 난이도는 상대별 레인지, 아니면 무작위 상대 */
export function multiEquity(view: MView, samples: number, rng: Rng, useRange: boolean): { equity: number; tops: number[] } {
  const { opps, tops } = multiOpponents(view);
  if (useRange) return { equity: equityVsRanges(view.hole, view.board, tops, samples, rng), tops };
  const mc = new MonteCarlo({ hero: view.hole, board: view.board, opponents: Math.max(1, Math.min(9, opps.length)), rng });
  mc.run(samples);
  return { equity: mc.result().equity, tops };
}

/** 온라인 빈자리 AI 봇 (D-040): 난이도별 승률 정확도·온도·블러핑 빈도는 1대1 AI의 파라미터를 그대로 쓴다 */
export function createMultiAI(difficulty: Difficulty, seed: string) {
  if (difficulty === 'master') return createMultiMaster(seed);
  const P = DIFFICULTY[difficulty];
  const rng: Rng = createRng(deriveSeed(seed, 'multi-ai', difficulty));
  // 다인원은 평가가 무거우므로 시행 수를 줄인다
  const samples = Math.round(P.samples / 2);
  return {
    difficulty,
    decide(view: MView): Action {
      const raw = multiEquity(view, samples, rng, P.useRange || P.rangeOnBigBets).equity;
      const equity = clamp(raw + (P.equityNoise ? gaussian(rng) * P.equityNoise : 0), 0, 1);
      const { options, bb } = buildMultiOptions(view, equity, P);
      const pool = options.filter((o) => !o.gated && !(equity > 0.9 && o.action.type === 'fold'));
      const raisesAll = options.filter((o) => o.action.type === 'raise' || o.action.type === 'allin');
      // 블러핑: 플랍 이후 승률이 낮고 아무도 공격하지 않았을 때 가끔
      const noAggr = !view.log.some((a) => a.street === view.street && isAggressiveKind(a.kind));
      if (raisesAll.length && equity < 0.3 && view.street !== 'preflop' && noAggr && rng.next() < P.bluffFreq) return raisesAll[0]!.action;
      const probs = softmax(
        pool.map((o) => o.ev / bb),
        P.temperature,
      );
      return pool[sampleIndex(probs, rng)]!.action;
    },
  };
}

export type MultiAI = ReturnType<typeof createMultiAI>;
