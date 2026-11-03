import type { HandState, LegalActions, Seat } from './types';

export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

export const currentBet = (h: HandState): number => Math.max(h.bets[0], h.bets[1]);

/**
 * s가 이번 스트리트에서 더 행동해야 하는가
 * - 올인(스택 0)이면 행동 없음
 * - 상대보다 덜 걸었으면 콜/폴드 결정이 필요
 * - 아직 행동하지 않았고 상대에게 칩이 남아 있으면 체크/베팅 기회가 있다
 *   (상대가 올인이고 금액을 맞췄으면 더 할 일이 없다)
 */
export function needsToAct(h: HandState, s: Seat): boolean {
  if (h.folded !== null || h.stacks[s] === 0) return false;
  const o = other(s);
  if (h.bets[s] < h.bets[o]) return true;
  return !h.acted[s] && h.stacks[o] > 0;
}

/** 스트리트 첫 행동자: 프리플랍은 딜러(SB), 이후는 비딜러(BB) */
export function firstToAct(h: HandState): Seat | null {
  const first = h.street === 'preflop' ? h.dealer : other(h.dealer);
  if (needsToAct(h, first)) return first;
  if (needsToAct(h, other(first))) return other(first);
  return null;
}

export function nextToAct(h: HandState, justActed: Seat): Seat | null {
  const o = other(justActed);
  if (needsToAct(h, o)) return o;
  if (needsToAct(h, justActed)) return justActed;
  return null;
}

export function getLegalActions(h: HandState): LegalActions {
  const s = h.toAct;
  if (s === null) throw new Error('지금은 행동할 차례인 플레이어가 없다');
  const o = other(s);
  const bet = currentBet(h);
  const toCall = bet - h.bets[s];
  const maxTo = h.bets[s] + h.stacks[s];
  // 레이즈: 마지막 완전 레이즈 이후 아직 행동하지 않았고, 상대가 올인이 아니며, 콜 이상 낼 칩이 있을 때
  const canRaise = !h.acted[s] && h.stacks[o] > 0 && maxTo > bet;
  return {
    seat: s,
    canFold: toCall > 0,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount: Math.min(toCall, h.stacks[s]),
    canRaise,
    minRaiseTo: canRaise ? Math.min(bet + h.lastRaiseSize, maxTo) : null,
    maxRaiseTo: canRaise ? maxTo : null,
    isBet: bet === 0,
    canAllIn: canRaise || (toCall > 0 && toCall >= h.stacks[s]),
  };
}
