import { describe, expect, it } from 'vitest';
import type { Action, MView } from '../../src/engine/multi';
import type { MEvent, MultiHandRecord } from '../../src/engine/multi';
import { HIDDEN_CARD, NEXT_HAND_MS, type RoomSettings, type ServerMessage, TURN_MS } from '../../src/online/protocol';
import { rotateArr, rotateEvent, toDisplay } from '../../src/online/remap';
import { type Client, type Clock, Room } from '../../server/room';

/** 손으로 돌리는 시계 */
function fakeClock(): Clock & { advance(ms: number): void } {
  let t = 1_000;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      timers.set(++id, { at: t + ms, fn });
      return id;
    },
    clearTimeout(h) {
      timers.delete(h as number);
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
  };
}

type Fake = Client & { inbox: ServerMessage[]; view(): MView | null; events(): MEvent[]; records(): MultiHandRecord[]; last<T extends ServerMessage['type']>(t: T): Extract<ServerMessage, { type: T }> | undefined };
function fake(name: string): Fake {
  const inbox: ServerMessage[] = [];
  const last = <T extends ServerMessage['type']>(t: T) => [...inbox].reverse().find((m) => m.type === t) as Extract<ServerMessage, { type: T }> | undefined;
  return {
    name,
    inbox,
    send: (m) => inbox.push(m),
    last,
    view: () => last('events')?.view ?? null,
    events: () => inbox.flatMap((m) => (m.type === 'events' ? m.events : [])),
    records: () => inbox.flatMap((m) => (m.type === 'handRecord' ? [m.record] : [])),
  };
}

const SETTINGS: RoomSettings = { showEquity: false, showCoach: true };

function setup(n: number) {
  const clock = fakeClock();
  const room = new Room('ROOM1', SETTINGS, clock, () => 'room-seed');
  const cs = Array.from({ length: n }, (_, i) => fake(`p${i}`));
  for (const c of cs) expect(room.join(c)).toBeTypeOf('number');
  room.start(cs[0]!);
  return { room, cs, clock };
}

/** 지금 차례인 사람이 체크/콜만 하며 핸드를 끝낸다 */
function playOut(room: Room, cs: Fake[]) {
  for (let i = 0; i < 100; i++) {
    const h = room.match!.hand!;
    if (h.result) return;
    const c = cs[h.toAct!]!;
    const v = c.view()!;
    expect(v.seat).toBe(0); // 각자 시점에서는 항상 좌석 0
    room.act(c, v.legal!.canCheck ? { type: 'check' } : { type: 'call' });
  }
  throw new Error('핸드가 끝나지 않음');
}

describe('온라인 방 (2~10명)', () => {
  it('방장만 시작, 시작하면 각자 회전된 이름과 자기 카드만 받는다', () => {
    const clock = fakeClock();
    const room = new Room('R', SETTINGS, clock, () => 's');
    const [a, b, c] = [fake('A'), fake('B'), fake('C')];
    room.join(a);
    room.join(b);
    room.start(b);
    expect(b.last('error')?.message).toMatch(/방장만/);
    room.join(c);
    room.start(a);
    expect(room.status).toBe('playing');
    expect(b.last('matchStart')?.names).toEqual(['B', 'C', 'A']);
    expect(b.last('matchStart')?.settings).toEqual(SETTINGS);
    for (const x of [a, b, c]) {
      const holes = x.events().filter((e) => e.t === 'hole');
      expect(holes).toHaveLength(6);
      for (const e of holes) if (e.t === 'hole') expect(e.card === HIDDEN_CARD).toBe(e.seat !== 0);
    }
    // 실제 카드와 일치
    const real = room.match!.hand!.hole[1]!;
    expect(b.events().filter((e) => e.t === 'hole' && e.seat === 0).map((e) => (e.t === 'hole' ? e.card : -2))).toEqual(real);
  });

  it('게임 중 참가·11번째 참가는 거절', () => {
    const { room } = setup(3);
    expect(room.join(fake('late'))).toMatch(/진행 중/);
    const full = new Room('F', SETTINGS, fakeClock());
    for (let i = 0; i < 10; i++) full.join(fake(`x${i}`));
    expect(full.join(fake('x10'))).toMatch(/꽉 찼/);
  });

  it('핸드가 끝나면 카드를 받은 사람마다 자기 시점 기록, 손익 합은 0', () => {
    const { room, cs } = setup(5);
    playOut(room, cs);
    const recs = cs.map((c) => c.records()[0]!);
    expect(recs.every(Boolean)).toBe(true);
    expect(recs.reduce((s, r) => s + r.result.playerDelta, 0)).toBe(0);
    const h = room.match!.hand!;
    recs.forEach((r, s) => {
      expect(r.n).toBe(5);
      expect(r.names[0]).toBe(`p${s}`);
      expect(r.hole[0]).toHaveLength(2);
      // 모두 체크/콜로 쇼다운까지 → 전원 공개
      expect(r.hole.every((x) => x.length === 2)).toBe(true);
      expect(r.board).toHaveLength(5);
      expect(r.stacksStart).toEqual(rotateArr(h.stacksStart, s));
    });
  });

  it('차례 시간이 지나면 체크(가능하면) 또는 폴드, 핸드가 끝나면 자동으로 다음 핸드', () => {
    const { room, cs, clock } = setup(3);
    const first = room.match!.hand!.toAct!;
    expect(cs[0]!.last('turn')?.seat).toBe(toDisplay(first, 0, 3));
    expect(cs[0]!.last('turn')?.deadline).toBe(1_000 + TURN_MS);
    clock.advance(TURN_MS);
    // 프리플랍 UTG는 체크할 수 없으므로 폴드
    expect(room.match!.hand!.folded[first]).toBe(true);
    // 계속 시간을 보내면 결국 핸드가 끝나고, NEXT_HAND_MS 뒤 2번째 핸드
    for (let i = 0; i < 20 && !room.match!.hand!.result; i++) clock.advance(TURN_MS);
    expect(room.match!.hand!.result).not.toBeNull();
    const n0 = room.match!.handNo;
    clock.advance(NEXT_HAND_MS);
    expect(room.match!.handNo).toBe(n0 + 1);
  });

  it('차례가 아닌 행동·불법 행동은 거절하고 상태는 그대로', () => {
    const { room, cs } = setup(4);
    const toAct = room.match!.hand!.toAct!;
    const wrong = cs[(toAct + 1) % 4]!;
    const before = room.match;
    room.act(wrong, { type: 'call' });
    expect(wrong.last('error')?.message).toBe('내 차례가 아닙니다');
    room.act(cs[toAct]!, { type: 'raise', to: 999_999 } as Action);
    expect(cs[toAct]!.last('error')?.message).toMatch(/허용되지 않는/);
    expect(room.match).toBe(before);
  });

  it('게임 중 퇴장: 다른 사람에게 알리고 그 자리는 폴드, 둘만 있던 방은 게임이 끝난다', () => {
    const { room, cs } = setup(3);
    const leaver = cs[1]!;
    room.leave(leaver);
    expect(cs[0]!.last('playerLeft')).toEqual({ type: 'playerLeft', seat: 1, name: 'p1' });
    expect(cs[2]!.last('playerLeft')).toEqual({ type: 'playerLeft', seat: 2, name: 'p1' });
    expect(room.match!.left[1]).toBe(true);
    expect(room.status).toBe('playing');
    room.leave(cs[2]!);
    expect(room.status).toBe('ended');
    expect(room.match!.winner).toBe(0);
    expect(cs[0]!.last('room')?.players).toEqual(['p0']);
    expect(cs[0]!.last('room')?.status).toBe('ended');
  });

  it('방장이 나가면 다음 사람이 방장', () => {
    const room = new Room('H', SETTINGS, fakeClock());
    const [a, b] = [fake('A'), fake('B')];
    room.join(a);
    room.join(b);
    room.leave(a);
    expect(b.last('room')?.host).toBe(0);
    expect(b.last('room')?.you).toBe(0);
    room.setSettings(b, { showEquity: true, showCoach: false });
    expect(b.last('room')?.settings).toEqual({ showEquity: true, showCoach: false });
  });
});

describe('좌석 회전 (순수 함수)', () => {
  it('v만큼 돌린 뒤 n−v만큼 돌리면 원래대로', () => {
    const { room, cs } = setup(6);
    playOut(room, cs);
    const events = cs[0]!.events();
    for (const v of [1, 3, 5]) for (const e of events) expect(rotateEvent(rotateEvent(e, v, 6), 6 - v, 6)).toEqual(e);
  });

  it('rotateArr·toDisplay', () => {
    expect(rotateArr(['a', 'b', 'c', 'd'], 1)).toEqual(['b', 'c', 'd', 'a']);
    expect(toDisplay(0, 1, 4)).toBe(3);
    expect(toDisplay(1, 1, 4)).toBe(0);
  });
});
