import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import type { Action, GameEvent, PlayerView } from '../../src/engine/game';
import type { HandRecord } from '../../src/engine/records';
import { HIDDEN_CARD, type ServerMessage } from '../../src/online/protocol';
import { eventsFor, remapEvent, remapView } from '../../src/online/remap';
import { type Client, Room } from '../../server/room';

/** 받은 메시지를 모아 두는 가짜 클라이언트 */
function fake(name: string): Client & { inbox: ServerMessage[]; view(): PlayerView | null; events(): GameEvent[]; records(): HandRecord[] } {
  const inbox: ServerMessage[] = [];
  return {
    name,
    inbox,
    send: (m) => inbox.push(m),
    view() {
      const last = [...inbox].reverse().find((m) => m.type === 'events');
      return last && last.type === 'events' ? last.view : null;
    },
    events() {
      return inbox.flatMap((m) => (m.type === 'events' ? m.events : []));
    },
    records() {
      return inbox.flatMap((m) => (m.type === 'handRecord' ? [m.record] : []));
    },
  };
}

function setup(seed = 'room-seed') {
  const room = new Room('ROOM1', () => 1_000, () => seed);
  const a = fake('철수');
  const b = fake('영희');
  expect(room.join(a)).toBe(0);
  expect(room.join(b)).toBe(1);
  return { room, a, b };
}

/** 지금 행동할 사람이 체크/콜만 하며 핸드를 끝낸다 */
function playOut(room: Room, a: ReturnType<typeof fake>, b: ReturnType<typeof fake>) {
  for (let i = 0; i < 30; i++) {
    const h = room.match!.hand!;
    if (h.result) return;
    const seat = h.toAct!;
    const c = seat === 0 ? a : b;
    const v = c.view()!;
    expect(v.seat).toBe(0); // 각자 자기 시점에서는 항상 좌석 0
    const action: Action = v.legal!.canCheck ? { type: 'check' } : { type: 'call' };
    room.act(seat, action);
  }
}

describe('온라인 방 (서버 엔진)', () => {
  it('둘이 들어오면 매치가 시작되고 각자 자기 시점만 받는다', () => {
    const { a, b } = setup();
    expect(a.inbox.some((m) => m.type === 'matchStart')).toBe(true);
    const ms = b.inbox.find((m) => m.type === 'matchStart');
    expect(ms && ms.type === 'matchStart' && ms.opponent).toBe('철수');
    // 상대 홀카드는 가려진다
    for (const c of [a, b]) {
      const holes = c.events().filter((e) => e.t === 'hole');
      expect(holes).toHaveLength(4);
      expect(holes.filter((e) => e.t === 'hole' && e.seat === 0).every((e) => e.t === 'hole' && e.card !== HIDDEN_CARD)).toBe(true);
      expect(holes.filter((e) => e.t === 'hole' && e.seat === 1).every((e) => e.t === 'hole' && e.card === HIDDEN_CARD)).toBe(true);
    }
  });

  it('좌석 1 플레이어의 이벤트는 재배치되어 자기 카드가 좌석 0으로 온다', () => {
    const { room, b } = setup();
    const real = room.match!.hand!.hole[1];
    const mine = b.events().filter((e) => e.t === 'hole' && e.seat === 0).map((e) => (e.t === 'hole' ? e.card : -2));
    expect(mine).toEqual(real);
  });

  it('차례가 아닌 행동·불법 행동은 오류로 돌려주고 상태는 그대로', () => {
    const { room, a, b } = setup();
    const toAct = room.match!.hand!.toAct!;
    const wrong = toAct === 0 ? b : a;
    const before = room.match;
    room.act(toAct === 0 ? 1 : 0, { type: 'check' });
    expect(wrong.inbox.at(-1)).toEqual({ type: 'error', message: '내 차례가 아닙니다' });
    expect(room.match).toBe(before);
    room.act(toAct, { type: 'raise', to: 999_999 });
    expect((toAct === 0 ? a : b).inbox.at(-1)?.type).toBe('error');
    expect(room.match).toBe(before);
  });

  it('핸드가 끝나면 양쪽에 각자 시점의 기록이 가고, 둘 다 준비해야 다음 핸드', () => {
    const { room, a, b } = setup();
    playOut(room, a, b);
    const ra = a.records();
    const rb = b.records();
    expect(ra).toHaveLength(1);
    expect(rb).toHaveLength(1);
    // 같은 핸드를 반대 좌석에서 본 기록: 카드가 서로 바뀌어 있고 증감은 부호 반대(또는 둘 다 0)
    expect(ra[0]!.hole[0]).toEqual(rb[0]!.hole[1]);
    expect(ra[0]!.hole[1]).toEqual(rb[0]!.hole[0]);
    expect(ra[0]!.result.playerDelta).toBe(-rb[0]!.result.playerDelta);
    expect(ra[0]!.board).toEqual(rb[0]!.board);
    // 기록 안 이벤트에는 양쪽 카드가 모두 있다 (경기 후 분석용)
    expect(rb[0]!.events.filter((e) => e.t === 'hole').every((e) => e.t === 'hole' && e.card !== HIDDEN_CARD)).toBe(true);
    expect(parseCards(rb[0]!.hole[0].join(' '))).toEqual(room.match!.hand!.hole[1]);
    // 기록은 재실행 검증을 통과한다
    const handNoBefore = room.match!.handNo;
    room.next(0);
    expect(room.match!.handNo).toBe(handNoBefore);
    expect(b.inbox.at(-1)).toEqual({ type: 'waitingNext', ready: [false, true] });
    room.next(1);
    expect(room.match!.handNo).toBe(handNoBefore + 1);
  });

  it('나가면 상대에게 알리고 매치가 사라진다', () => {
    const { room, a, b } = setup();
    room.leave(1);
    expect(a.inbox.at(-1)).toEqual({ type: 'opponentLeft' });
    expect(room.match).toBeNull();
    expect(b.inbox.at(-1)?.type).not.toBe('opponentLeft');
  });
});

describe('좌석 재배치 (순수 함수)', () => {
  it('두 번 뒤집으면 원래대로', () => {
    const { room, a, b } = setup();
    playOut(room, a, b);
    const events = a.records()[0]!.events;
    expect(events.length).toBeGreaterThan(5);
    for (const e of events) expect(remapEvent(remapEvent(e))).toEqual(e);
  });

  it('eventsFor: 좌석 0은 그대로(상대 카드만 가림), 좌석 1은 좌석이 바뀐다', () => {
    const ev: GameEvent[] = [
      { t: 'hole', seat: 0, card: 5, index: 0 },
      { t: 'hole', seat: 1, card: 9, index: 0 },
      { t: 'award', winner: 1, won: [0, 100], stacks: [10, 20] },
    ];
    expect(eventsFor(ev, 0)).toEqual([{ t: 'hole', seat: 0, card: 5, index: 0 }, { t: 'hole', seat: 1, card: HIDDEN_CARD, index: 0 }, ev[2]]);
    expect(eventsFor(ev, 1)).toEqual([
      { t: 'hole', seat: 1, card: HIDDEN_CARD, index: 0 },
      { t: 'hole', seat: 0, card: 9, index: 0 },
      { t: 'award', winner: 0, won: [100, 0], stacks: [20, 10] },
    ]);
  });

  it('remapView는 좌석·스택·베팅·로그·합법 행동의 좌석을 모두 뒤집는다', () => {
    const { room } = setup();
    const h = room.match!.hand!;
    const seat = h.toAct!;
    const pv: PlayerView = {
      seat, handNo: 1, street: 'preflop', dealer: h.dealer, sb: 250, bb: 500, hole: [1, 2], board: [], stacks: [100, 200], bets: [1, 2], pot: 0, toAct: seat,
      log: [{ seat: 1, street: 'preflop', kind: 'call', amount: 1, to: 1, allIn: false, potAfter: 2 }],
      legal: { seat, canFold: true, canCheck: false, canCall: true, callAmount: 1, canRaise: true, minRaiseTo: 2, maxRaiseTo: 100, isBet: false, canAllIn: true },
      startingStack: 50_000,
    };
    const r = remapView(pv);
    expect(r.seat).toBe(seat === 0 ? 1 : 0);
    expect(r.stacks).toEqual([200, 100]);
    expect(r.bets).toEqual([2, 1]);
    expect(r.log[0]!.seat).toBe(0);
    expect(r.legal!.seat).toBe(seat === 0 ? 1 : 0);
    expect(r.dealer).toBe(h.dealer === 0 ? 1 : 0);
  });
});
