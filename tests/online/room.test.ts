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

  it('게임 중에 들어오면 대기방에서 기다리다 다음 게임부터 함께한다', () => {
    const { room, cs, clock } = setup(2);
    const late = fake('late');
    expect(room.join(late)).toBe(2);
    expect(late.last('room')?.status).toBe('playing');
    expect(late.last('room')?.seated).toEqual([true, true, false]);
    // 관전: 진행 중인 게임을 받지만 모든 홀카드는 가려져 있다
    expect(late.last('matchStart')?.spectator).toBe(true);
    expect(late.events().filter((e) => e.t === 'hole').every((e) => e.t === 'hole' && e.card === HIDDEN_CARD)).toBe(true)
    // 한 명이 나가면 게임이 끝나고, 기다리던 사람은 대기방에 남는다
    room.leave(cs[1]!);
    expect(room.status).toBe('ended');
    expect(late.last('room')?.players).toEqual(['p0', 'late']);
    room.start(cs[0]!);
    expect(late.last('matchStart')?.names).toEqual(['late', 'p0']);
    void clock;
  });

  it('11번째 참가는 거절', () => {
    const full = new Room('F', SETTINGS, fakeClock());
    for (let i = 0; i < 10; i++) full.join(fake(`x${i}`));
    expect(full.join(fake('x10'))).toMatch(/꽉 찼/);
  });

  it('비밀번호 방: 만든 사람은 그냥, 다른 사람은 4자리가 맞아야 하고, 1분에 5번 틀리면 막힌다', () => {
    const clock = fakeClock();
    const room = new Room('P', SETTINGS, clock, () => 's', '비밀 방', '0427');
    expect(room.join(fake('host'))).toBe(0);
    expect(room.join(fake('a'))).toMatch(/비밀번호가 필요/);
    expect(room.join(fake('b'), '1111')).toMatch(/틀렸습니다/);
    expect(room.join(fake('c'), '0427')).toBe(1);
    for (let i = 0; i < 3; i++) room.join(fake('x'), '9999');
    // 실패 5번 → 맞는 비밀번호도 잠시 막힌다
    expect(room.join(fake('d'), '0427')).toMatch(/잠시 막혔/);
    clock.advance(60_001);
    expect(room.join(fake('d'), '0427')).toBe(2);
    expect(room.summary()).toMatchObject({ id: 'P', title: '비밀 방', host: 'host', players: 3, locked: true, status: 'waiting' });
    expect(JSON.stringify(room.summary())).not.toContain('0427');
  });

  it('방 상태가 바뀔 때마다 onChange (공개 목록 갱신)', () => {
    const room = new Room('L', SETTINGS, fakeClock());
    let n = 0;
    room.onChange = () => n++;
    room.join(fake('a'));
    room.join(fake('b'));
    expect(n).toBe(2);
    expect(room.summary()).toMatchObject({ players: 2, locked: false, host: 'a' });
  });

  it('핸드가 끝나면 카드를 받은 사람마다 자기 시점 기록, 손익 합은 0', () => {
    const { room, cs } = setup(5);
    // p1만 자동 숨김을 끈다 → 져도 손이 공개된다
    room.setPrefs(cs[1]!, false);
    playOut(room, cs);
    const recs = cs.map((c) => c.records()[0]!);
    expect(recs.every(Boolean)).toBe(true);
    expect(recs.reduce((s, r) => s + r.result.playerDelta, 0)).toBe(0);
    const h = room.match!.hand!;
    recs.forEach((r, s) => {
      expect(r.n).toBe(5);
      expect(r.names[0]).toBe(`p${s}`);
      expect(r.hole[0]).toHaveLength(2);
      // 쇼다운: 이긴 사람·자동 숨김을 끈 사람(p1)·나 자신의 손만 보인다
      const winners = new Set(h.result!.winners.map((w) => (w - s + 5) % 5));
      r.hole.forEach((x, d) => expect(x.length === 2).toBe(d === 0 || winners.has(d) || (1 - s + 5) % 5 === d));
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

describe('다시 연결·관전·채팅·보여주기·봇 (D-040)', () => {
  it('끊겨도 60초 안에 같은 토큰으로 돌아오면 같은 자리와 카드로 이어진다', () => {
    const { room, cs, clock } = setup(3);
    const token = cs[1]!.last('joined')!.token;
    const myCards = room.match!.hand!.hole[1]!.slice();
    room.disconnect(cs[1]!);
    expect(cs[0]!.last('room')?.connected).toEqual([true, false, true]);
    clock.advance(30_000);
    const back = fake('p1');
    expect(room.resume(token, back)).toBe(true);
    expect(back.last('matchStart')?.resumed).toBe(true);
    const holes = back.events().filter((e) => e.t === 'hole' && e.seat === 0).map((e) => (e.t === 'hole' ? e.card : -2));
    expect(holes).toEqual(myCards);
    expect(cs[0]!.last('room')?.connected).toEqual([true, true, true]);
    // 다시 끊기고 60초가 지나면 자리를 비운다
    room.disconnect(back);
    clock.advance(60_001);
    expect(room.match!.left[1]).toBe(true);
    expect(room.resume(token, fake('p1'))).toBe(false);
  });

  it('끊긴 사람의 차례는 시간 초과로 처리된다', () => {
    const { room, cs, clock } = setup(3);
    const s = room.match!.hand!.toAct!;
    room.disconnect(cs[s]!);
    clock.advance(30_000);
    expect(room.match!.hand!.folded[s]).toBe(true);
  });

  it('채팅·반응: 모두에게, 받는 사람 시점의 좌석으로, 너무 빠른 연속은 무시', () => {
    const { room, cs, clock } = setup(3);
    room.chat(cs[1]!, '안녕');
    expect(cs[0]!.last('chat')).toMatchObject({ from: 'p1', seat: 1, text: '안녕' });
    expect(cs[2]!.last('chat')).toMatchObject({ from: 'p1', seat: 2 });
    room.chat(cs[1]!, '도배');
    expect(cs[0]!.inbox.filter((m) => m.type === 'chat')).toHaveLength(1);
    clock.advance(1000);
    room.react(cs[1]!, '🔥');
    expect(cs[1]!.last('react')).toMatchObject({ seat: 0, emoji: '🔥' });
  });

  it('칩 선물: 내 시점 좌석으로 보내고, 모두 자기 시점으로 받고, 차례인 사람의 view는 유지된다', () => {
    const { room, cs, clock } = setup(3);
    const h = room.match!.hand!;
    const actor = h.toAct!;
    const giver = (actor + 1) % 3; // 차례가 아닌 사람 → 핸드에 살아 있어 거절
    room.donate(cs[giver]!, 1, 500);
    expect(cs[giver]!.last('error')?.message).toContain('선물할 수 없습니다');
    // 핸드를 끝내고 선물: giver(실제) → 그 왼쪽 사람 = 내 시점 좌석 1
    playOut(room, cs);
    const before = room.match!.stacks.slice();
    room.donate(cs[giver]!, 1, 500);
    const to = (giver + 1) % 3;
    expect(room.match!.stacks[giver]).toBe(before[giver]! - 500);
    expect(room.match!.stacks[to]).toBe(before[to]! + 500);
    // 각자 자기 시점으로 받는다
    const ev = cs[to]!.events().at(-1)!;
    expect(ev).toMatchObject({ t: 'donate', from: toDisplay(giver, to, 3), to: 0, amount: 500 });
    // 연타는 무시
    room.donate(cs[giver]!, 1, 500);
    expect(room.match!.stacks[to]).toBe(before[to]! + 500);
    clock.advance(1_100);
    room.donate(cs[giver]!, 1, 500);
    expect(room.match!.stacks[to]).toBe(before[to]! + 1_000);
    // 다음 핸드는 바뀐 스택으로 시작한다
    clock.advance(NEXT_HAND_MS);
    const start = cs[to]!.events().filter((e) => e.t === 'handStart').at(-1)!;
    expect(start.t === 'handStart' && start.stacks[0]).toBe(before[to]! + 1_000);
  });

  it('폴드로 이긴 사람은 카드를 보여줄 수 있고, 폴드한 사람은 못 보여준다', () => {
    const { room, cs } = setup(3);
    // 모두 폴드 → BB 승리
    while (!room.match!.hand!.result) {
      const t = room.match!.hand!.toAct!;
      room.act(cs[t]!, { type: 'fold' });
    }
    const h = room.match!.hand!;
    const winner = h.result!.winners[0]!;
    const folder = [0, 1, 2].find((s) => h.folded[s])!;
    room.show(cs[folder]!);
    expect(cs[0]!.inbox.some((m) => m.type === 'shown')).toBe(false);
    room.show(cs[winner]!);
    expect(cs[0]!.last('shown')).toEqual({ type: 'shown', seat: toDisplay(winner, 0, 3), cards: h.hole[winner] });
    // 두 번은 안 보낸다
    room.show(cs[winner]!);
    expect(cs[0]!.inbox.filter((m) => m.type === 'shown')).toHaveLength(1);
  });

  it('AI 봇: 방장만 넣고, 사람과 봇이 끝까지 게임을 마친다 (봇은 등수 훅에 안 들어간다)', () => {
    const clock = fakeClock();
    const room = new Room('B', SETTINGS, clock, () => 'bot-seed');
    const me = fake('me');
    room.join(me);
    const other = fake('other');
    room.join(other);
    room.addBot(other, 'hard');
    expect(other.last('error')?.message).toMatch(/방장만/);
    room.addBot(me, 'easy');
    room.addBot(me, 'hard');
    expect(me.last('room')?.bots).toEqual([false, false, true, true]);
    room.removeBot(me, 2);
    room.addBot(me, 'normal');
    let result: { order: string[]; n: number } | null = null;
    room.hooks.matchEnded = (order, n) => (result = { order: order.map((c) => c.name), n });
    let hands = 0;
    room.hooks.handEnded = () => hands++;
    room.start(me);
    // 사람 둘은 체크/콜, 봇은 스스로 (가짜 시계로 시간을 보낸다)
    for (let i = 0; i < 20_000 && room.status === 'playing'; i++) {
      const h = room.match!.hand!;
      if (!h.result && (h.toAct === 0 || h.toAct === 1)) {
        const c = h.toAct === 0 ? me : other;
        const v = c.view();
        if (v?.legal) room.act(c, v.legal.canCheck ? { type: 'check' } : { type: 'call' });
        else clock.advance(100);
      } else clock.advance(500);
    }
    expect(room.status).toBe('ended');
    expect(hands).toBeGreaterThan(0);
    expect(result).not.toBeNull();
    expect(result!.n).toBe(4);
    expect(result!.order.every((x) => x === 'me' || x === 'other')).toBe(true);
  });

  it('봇만 남으면 방은 비었다', () => {
    const room = new Room('E', SETTINGS, fakeClock());
    const me = fake('me');
    room.join(me);
    room.addBot(me, 'easy');
    expect(room.empty).toBe(false);
    room.leave(me);
    expect(room.empty).toBe(true);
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
