import type { MEvent, MHandResult, MHandState, MView } from '../engine/multi';
import { HIDDEN_CARD } from './protocol';

// 좌석 회전 (D-037): 화면·승률·코치·기록이 모두 "나 = 좌석 0"을 가정하므로,
// 서버 좌석 v인 사람에게는 좌석 s를 (s − v) mod n으로 바꿔 보낸다. 시계 방향 순서는 그대로다. 순수 함수.

export const toDisplay = (s: number, viewer: number, n: number) => (s - viewer + n) % n;

/** 배열을 회전: 결과[d] = 원래[(d + viewer) mod n] */
export const rotateArr = <T>(arr: readonly T[], viewer: number): T[] => arr.map((_, d) => arr[(d + viewer) % arr.length]!);

function rotateResult(r: MHandResult, v: number, n: number): MHandResult {
  const d = (s: number) => toDisplay(s, v, n);
  return {
    ...r,
    won: rotateArr(r.won, v),
    deltas: rotateArr(r.deltas, v),
    winners: r.winners.map(d),
    pots: r.pots.map((p) => ({ ...p, eligible: p.eligible.map(d), winners: p.winners.map(d) })),
    shown: r.shown.map((x) => ({ ...x, seat: d(x.seat) })),
    ...(r.second ? { second: r.second.map((x) => ({ ...x, seat: d(x.seat) })) } : {}),
  };
}

export function rotateEvent(e: MEvent, v: number, n: number): MEvent {
  const d = (s: number) => toDisplay(s, v, n);
  switch (e.t) {
    case 'handStart':
      return { ...e, button: d(e.button), stacks: rotateArr(e.stacks, v), inHand: rotateArr(e.inHand, v) };
    case 'blind':
    case 'hole':
    case 'action':
    case 'betReturned':
    case 'playerOut':
      return { ...e, seat: d(e.seat) };
    case 'showdown':
      return { ...e, hands: e.hands.map((h) => ({ ...h, seat: d(h.seat) })), ...(e.second ? { second: e.second.map((h) => ({ ...h, seat: d(h.seat) })) } : {}) };
    case 'rebuy':
      return { ...e, seat: d(e.seat), stacks: rotateArr(e.stacks, v) };
    case 'award':
      return { ...e, won: rotateArr(e.won, v), stacks: rotateArr(e.stacks, v), pots: e.pots.map((p) => ({ ...p, eligible: p.eligible.map(d), winners: p.winners.map(d) })) };
    case 'handEnd':
      return { ...e, result: rotateResult(e.result, v, n) };
    case 'matchEnd':
      return { ...e, winner: d(e.winner) };
    case 'donate':
      return { ...e, from: d(e.from), to: d(e.to), stacks: rotateArr(e.stacks, v) };
    default:
      return e;
  }
}

/** viewer 시점으로: 남의 홀카드를 가리고 좌석을 회전한다. 쇼다운 이벤트의 공개 카드는 그대로 보인다 */
export function eventsFor(events: readonly MEvent[], viewer: number, n: number): MEvent[] {
  return events.map((e) => rotateEvent(e.t === 'hole' && e.seat !== viewer ? { ...e, card: HIDDEN_CARD } : e, viewer, n));
}

export function rotateView(view: MView, v: number): MView {
  const d = (s: number) => toDisplay(s, v, view.n);
  return {
    ...view,
    seat: d(view.seat),
    button: d(view.button),
    stacks: rotateArr(view.stacks, v),
    bets: rotateArr(view.bets, v),
    folded: rotateArr(view.folded, v),
    inHand: rotateArr(view.inHand, v),
    toAct: view.toAct === null ? null : d(view.toAct),
    log: view.log.map((a) => ({ ...a, seat: d(a.seat) })),
    legal: view.legal ? { ...view.legal, seat: d(view.legal.seat) } : null,
  };
}

/** 핸드 상태 회전 (기록 생성용) */
export function rotateHand(h: MHandState, v: number): MHandState {
  const d = (s: number) => toDisplay(s, v, h.n);
  return {
    ...h,
    button: d(h.button),
    sbSeat: h.sbSeat === null ? null : d(h.sbSeat),
    bbSeat: d(h.bbSeat),
    inHand: rotateArr(h.inHand, v),
    hole: rotateArr(h.hole, v),
    stacksStart: rotateArr(h.stacksStart, v),
    stacks: rotateArr(h.stacks, v),
    bets: rotateArr(h.bets, v),
    contributed: rotateArr(h.contributed, v),
    folded: rotateArr(h.folded, v),
    acted: rotateArr(h.acted, v),
    toAct: h.toAct === null ? null : d(h.toAct),
    log: h.log.map((a) => ({ ...a, seat: d(a.seat) })),
    result: h.result ? rotateResult(h.result, v, h.n) : null,
  };
}
