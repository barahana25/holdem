import { other, type PlayerView } from '../game';
import { clamp, evCall, evRaise } from './math';
import { handPercentile } from './range';
import type { Candidate } from './types';

// 후보 행동과 1단계 기대값 (AI와 코치가 같은 모델을 쓴다 — D-028)

/**
 * 상대 폴드 확률: 상대는 자기가 받는 팟 오즈(콜에 필요한 승률)보다 승률이 낮은 핸드를 접는다.
 * 상대 핸드의 승률이 대략 고르게 퍼져 있다고 보면, 폴드 비율 ≈ 상대 팟 오즈.
 * (처음에는 "베팅이 클수록 더 접는다"는 단순 모델을 썼는데, 큰 올인을 지나치게 좋게 평가해
 *  매치가 몇 핸드 만에 끝났다 → design-decisions D-025)
 */
export function foldProb(oppOdds: number, tendency: number): number {
  return clamp(oppOdds * tendency, 0, 0.85);
}

/** 콜을 받으면 상대는 승률 ≥ 팟 오즈인 핸드만 남으므로 내 승률이 떨어진다. 넛(1)은 그대로 */
export function equityWhenCalled(e: number, oppOdds: number): number {
  return e ** (1 + 1.5 * oppOdds);
}

/** 후보 생성에 쓰는 난이도 파라미터 (DifficultyParams의 부분집합) */
export interface OptionParams {
  betSizes: number[];
  openSizes: number[];
  considerAllIn: boolean;
  reraiseTop: [number, number];
  postflopReraiseEquity: number;
}

export interface Option extends Omit<Candidate, 'prob'> {
  /** 리레이즈 문턱에 걸린 후보 (일반 선택에서는 빼고, 블러핑에만 쓸 수 있다) */
  gated: boolean;
}

/** 지금 상황에서 레이즈 후보의 EV를 계산하는 데 필요한 값들 */
export interface RaiseContext {
  pot: number;
  potAfterCall: number;
  kFold: number;
  /** 더 올리는 것이 문턱(리레이즈·올인 제한)을 넘지 않는가 */
  raiseAllowed: boolean;
}

/** 특정 총액(to)으로 베팅·레이즈할 때의 1단계 기대값 */
export function raiseEV(view: PlayerView, equity: number, to: number, ctx: Pick<RaiseContext, 'pot' | 'kFold'>): number {
  const me = view.seat;
  const opSeat = other(me);
  const myAdd = to - view.bets[me];
  // 상대가 콜하려면 더 내야 하는 금액 (상대 스택 이상은 못 낸다)
  const oppCall = Math.min(to - view.bets[opSeat], view.stacks[opSeat]);
  const oppOdds = oppCall / (ctx.pot + myAdd + oppCall);
  const f = foldProb(oppOdds, ctx.kFold);
  return evRaise({ foldProb: f, equityWhenCalled: equityWhenCalled(equity, oppOdds), pot: ctx.pot, myAdd, oppCall });
}

/**
 * 합법 행동으로부터 후보 목록과 기대값을 만든다.
 *  - 폴드 0, 체크 e·P, 콜 e·(P+C)−C, 베팅·레이즈는 raiseEV
 *  - 리레이즈 문턱(프리플랍은 Chen 백분위, 이후는 승률)에 걸리면 gated
 *  - 올인은 SPR ≤ 4이거나 리버 넛에 가까울 때만 후보에 넣는다 (D-025)
 */
export function buildOptions(view: PlayerView, equity: number, kFold: number, P: OptionParams): Option[] {
  const legal = view.legal;
  if (!legal) throw new Error('행동할 차례가 아니다');
  const me = view.seat;
  const opSeat = other(me);
  const bb = view.bb;
  const pot = view.pot + view.bets[0] + view.bets[1];
  const bet = Math.max(view.bets[0], view.bets[1]);
  const call = legal.callAmount;

  const cands: Option[] = [];
  if (legal.canFold) cands.push({ label: '폴드', action: { type: 'fold' }, ev: 0, gated: false });
  if (legal.canCheck) cands.push({ label: '체크', action: { type: 'check' }, ev: equity * pot, gated: false });
  if (legal.canCall) cands.push({ label: `콜 ${call.toLocaleString()}`, action: { type: 'call' }, ev: evCall(equity, pot, call), gated: false });

  // 리레이즈 문턱: 이미 레이즈가 나왔으면 강한 핸드로만 다시 올린다.
  // 1단계 EV는 상대가 접을 가능성만으로 리레이즈를 이득으로 보아 3벳·4벳 전쟁이 났다 (D-025)
  const raisesThisStreet = view.log.filter((a) => a.street === view.street && (a.kind === 'bet' || a.kind === 'raise')).length;
  let raiseAllowed = legal.canRaise;
  if (raiseAllowed && view.street === 'preflop' && raisesThisStreet >= 1) {
    const need = P.reraiseTop[raisesThisStreet >= 2 ? 1 : 0];
    raiseAllowed = handPercentile(view.hole[0]!, view.hole[1]!) >= need;
  } else if (raiseAllowed && view.street !== 'preflop' && raisesThisStreet >= 1) {
    raiseAllowed = equity >= P.postflopReraiseEquity;
  }

  if (legal.canRaise) {
    const min = legal.minRaiseTo!;
    const max = legal.maxRaiseTo!;
    const targets = new Set<number>();
    const potAfterCall = pot + (bet - view.bets[me]);
    if (view.street === 'preflop' && bet === bb) {
      for (const x of P.openSizes) targets.add(Math.round(x * bb));
    } else if (view.street === 'preflop') {
      targets.add(bet * 3); // 리레이즈는 3배
    } else {
      for (const f of P.betSizes) targets.add(Math.round(bet + f * potAfterCall));
    }
    // 올인은 남은 스택이 팟에 비해 작거나(SPR ≤ 4) 넛에 가까울 때만 후보로 둔다.
    // 1단계 EV 근사는 깊은 스택의 올인을 과대평가해 게임이 몇 핸드 만에 끝났다 (D-025)
    if (P.considerAllIn && allInReasonable(view, equity, potAfterCall)) targets.add(max);
    const tos = [...targets].map((t) => clamp(Math.round(t / (bb / 2)) * (bb / 2), min, max));
    for (const to of [...new Set(tos)].sort((a, b) => a - b)) {
      const isAllIn = to === max;
      cands.push({
        label: `${isAllIn ? '올인' : legal.isBet ? '베팅' : '레이즈'} ${to.toLocaleString()}`,
        action: isAllIn ? { type: 'allin' } : { type: 'raise', to },
        ev: raiseEV(view, equity, to, { pot, kFold }),
        gated: !raiseAllowed,
      });
    }
  }
  return cands;
}

/** 올인이 1단계 EV 모델로 평가해도 되는 상황인가 (SPR ≤ 4 또는 리버 넛) */
export function allInReasonable(view: PlayerView, equity: number, potAfterCall: number): boolean {
  const spr = Math.min(view.stacks[0], view.stacks[1]) / Math.max(potAfterCall, 1);
  return spr <= 4 || (view.street === 'river' && equity > 0.9);
}
