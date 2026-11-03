import type { GameEvent, HandResult, HandState, LoggedAction, Pair, PlayerView, Seat } from '../engine/game';
import { HIDDEN_CARD } from './protocol';

// 좌석 재배치 (D-034): 화면·승률·코치·기록은 모두 "나 = 좌석 0"을 가정한다.
// 서버의 실제 좌석이 1인 플레이어에게는 모든 좌석 번호를 뒤집어 보낸다. 순수 함수.

const swapSeat = (s: Seat): Seat => (s === 0 ? 1 : 0);
const swapPair = <T>(p: Pair<T>): Pair<T> => [p[1], p[0]];
const swapWinner = (w: Seat | 'split'): Seat | 'split' => (w === 'split' ? 'split' : swapSeat(w));

export function remapResult(r: HandResult): HandResult {
  return {
    ...r,
    winner: swapWinner(r.winner),
    won: swapPair(r.won),
    deltas: swapPair(r.deltas),
    ...(r.scores ? { scores: swapPair(r.scores) } : {}),
    ...(r.bestFive ? { bestFive: swapPair(r.bestFive) } : {}),
  };
}

export const remapLog = (log: readonly LoggedAction[]): LoggedAction[] => log.map((a) => ({ ...a, seat: swapSeat(a.seat) }));

export function remapEvent(e: GameEvent): GameEvent {
  switch (e.t) {
    case 'handStart':
      return { ...e, dealer: swapSeat(e.dealer), stacks: swapPair(e.stacks) };
    case 'blind':
    case 'hole':
    case 'action':
    case 'betReturned':
      return { ...e, seat: swapSeat(e.seat) };
    case 'showdown':
      return { ...e, hole: swapPair(e.hole), scores: swapPair(e.scores), bestFive: swapPair(e.bestFive) };
    case 'award':
      return { ...e, winner: swapWinner(e.winner), won: swapPair(e.won), stacks: swapPair(e.stacks) };
    case 'handEnd':
      return { ...e, result: remapResult(e.result) };
    case 'matchEnd':
      return { ...e, winner: swapSeat(e.winner) };
    default:
      return e;
  }
}

/** viewer 좌석 기준으로: 좌석 1이면 뒤집고, 상대 홀카드는 가린다 */
export function eventsFor(events: readonly GameEvent[], viewer: Seat): GameEvent[] {
  return events.map((e) => {
    const hidden: GameEvent = e.t === 'hole' && e.seat !== viewer ? { ...e, card: HIDDEN_CARD } : e;
    return viewer === 1 ? remapEvent(hidden) : hidden;
  });
}

export function remapView(v: PlayerView): PlayerView {
  return {
    ...v,
    seat: swapSeat(v.seat),
    dealer: swapSeat(v.dealer),
    stacks: swapPair(v.stacks),
    bets: swapPair(v.bets),
    toAct: v.toAct === null ? null : swapSeat(v.toAct),
    log: remapLog(v.log),
    legal: v.legal ? { ...v.legal, seat: swapSeat(v.legal.seat) } : null,
  };
}

/** 핸드 상태를 뒤집는다 (기록 생성용: buildHandRecord가 좌석 0을 "사람"으로 본다) */
export function remapHandState(h: HandState): HandState {
  return {
    ...h,
    dealer: swapSeat(h.dealer),
    hole: swapPair(h.hole),
    stacksStart: swapPair(h.stacksStart),
    stacks: swapPair(h.stacks),
    bets: swapPair(h.bets),
    contributed: swapPair(h.contributed),
    acted: swapPair(h.acted),
    toAct: h.toAct === null ? null : swapSeat(h.toAct),
    folded: h.folded === null ? null : swapSeat(h.folded),
    log: remapLog(h.log),
    result: h.result ? remapResult(h.result) : null,
  };
}
