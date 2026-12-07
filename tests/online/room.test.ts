import { describe, expect, it } from 'vitest';
import type { Action, MView } from '../../src/engine/multi';
import type { MEvent, MultiHandRecord } from '../../src/engine/multi';
import { DEFAULT_ROOM_SETTINGS, HIDDEN_CARD, NEXT_HAND_MS, RECONNECT_GRACE_MS, type RoomSettings, type ServerMessage, TURN_MS } from '../../src/online/protocol';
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

const SETTINGS: RoomSettings = { ...DEFAULT_ROOM_SETTINGS, showEquity: false, showCoach: true };

function setup(n: number, settings: RoomSettings = SETTINGS) {
  const clock = fakeClock();
  const room = new Room('ROOM1', settings, clock, () => 'room-seed');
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

  it('정원이 찬 방의 11번째 입장은 관전이며 게임 좌석은 10개를 유지한다', () => {
    const full = new Room('F', SETTINGS, fakeClock());
    const players = Array.from({ length: 10 }, (_, i) => fake(`x${i}`));
    for (const p of players) full.join(p);
    const watcher = fake('watcher');
    expect(full.join(watcher)).toBe(10);
    expect(full.summary()).toMatchObject({ players: 10, spectators: 1, max: 10 });
    expect(watcher.last('room')!.observers?.[10]).toBe(true);
    full.start(players[0]!);
    expect(full.match!.n).toBe(10);
    expect(watcher.last('matchStart')).toMatchObject({ spectator: true, names: players.map((p) => p.name) });
    expect(watcher.view()).toBeNull();
    const holes = watcher.events().filter((e) => e.t === 'hole');
    expect(holes).toHaveLength(20);
    for (const event of holes) if (event.t === 'hole') expect(event.card).toBe(HIDDEN_CARD);
    const before = JSON.stringify(full.match);
    full.act(watcher, { type: 'allin' });
    full.show(watcher);
    full.donate(watcher, 0, 100);
    expect(JSON.stringify(full.match)).toBe(before);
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
    room.setSettings(b, { ...SETTINGS, showEquity: true, showCoach: false });
    expect(b.last('room')?.settings).toMatchObject({ showEquity: true, showCoach: false });
  });
});

describe('방 상태 저장·복구 (D-044)', () => {
  it('핸드 중에 저장한 상태로 방을 되살리면 토큰으로 돌아와 같은 카드·같은 차례로 이어진다', () => {
    const { room, cs, clock } = setup(3);
    // 한 번 행동해 두고 저장
    const h0 = room.match!.hand!;
    room.act(cs[h0.toAct!]!, { type: 'call' });
    const snap = JSON.parse(JSON.stringify(room.snapshot())) as ReturnType<Room['snapshot']>;
    const totalBefore = room.match!.stacks.reduce((a, b) => a + b, 0);
    const actor = room.match!.hand!.toAct!;
    const myHole = cs.map((c) => c.events().filter((e) => e.t === 'hole' && e.seat === 0).map((e) => (e.t === 'hole' ? e.card : -1)));

    const room2 = Room.restore(snap, clock, () => 'room-seed');
    let closed = 0;
    room2.onEmpty = () => closed++;
    expect(room2.status).toBe('playing');
    expect(room2.summary()).toMatchObject({ id: 'ROOM1', players: 3 });
    // 모두 끊긴 상태 → 토큰으로 돌아온다
    const ds = cs.map((_, i) => fake(`q${i}`));
    ds.forEach((d, i) => expect(room2.resume(cs[i]!.last('joined')!.token, d)).toBe(true));
    expect(room2.resume('nope', fake('x'))).toBe(false);
    ds.forEach((d, i) => {
      expect(d.last('matchStart')).toMatchObject({ resumed: true, matchId: snap.matchId });
      expect(d.events().filter((e) => e.t === 'hole' && e.seat === 0).map((e) => (e.t === 'hole' ? e.card : -1))).toEqual(myHole[i]);
      expect(d.last('room')?.connected).toEqual([true, true, true]);
    });
    // 차례인 사람만 view를 받고, 이어서 행동할 수 있다
    expect(ds[actor]!.view()?.legal).toBeTruthy();
    expect(ds[(actor + 1) % 3]!.view()).toBeNull();
    room2.act(ds[(actor + 1) % 3]!, { type: 'fold' });
    expect(ds[(actor + 1) % 3]!.last('error')?.message).toContain('차례');
    playOut(room2, ds);
    expect(room2.match!.hand!.result).toBeTruthy();
    expect(room2.match!.stacks.reduce((a, b) => a + b, 0)).toBe(totalBefore);
    // 다음 핸드도 평소처럼
    clock.advance(NEXT_HAND_MS);
    expect(room2.match!.hand!.handNo).toBe(2);
    expect(closed).toBe(0);
  });

  it('아무도 돌아오지 않으면 60초 뒤 방이 닫히고, 차례 타이머는 남은 시간으로 다시 돈다', () => {
    const { room, clock } = setup(2);
    clock.advance(10_000); // 20초 남음
    const snap = room.snapshot();
    const room2 = Room.restore(snap, clock, () => 'room-seed');
    let closed = 0;
    room2.onEmpty = () => closed++;
    const before = room2.match!.hand!.log.length;
    clock.advance(19_000);
    expect(room2.match!.hand!.log.length).toBe(before);
    clock.advance(1_500);
    expect(room2.match!.hand!.log.length).toBe(before + 1); // 시간 초과 처리
    clock.advance(RECONNECT_GRACE_MS);
    expect(closed).toBe(1);
  });

  it('봇이 있는 방: 복구 뒤 봇 차례면 봇이 알아서 진행하고, 핸드 사이였으면 다음 핸드가 시작된다', () => {
    const clock = fakeClock();
    const room = new Room('BOT01', SETTINGS, clock, () => 'bot-seed');
    const a = fake('a');
    room.join(a);
    room.addBot(a, 'easy');
    room.addBot(a, 'easy');
    room.start(a);
    // 사람 차례가 아니게 될 때까지 진행
    for (let i = 0; i < 10; i++) {
      const h = room.match!.hand!;
      if (h.result) break;
      if (h.toAct === 0) room.act(a, room.match!.hand!.toAct === 0 ? (a.view()!.legal!.canCheck ? { type: 'check' } : { type: 'call' }) : { type: 'fold' });
      else clock.advance(2_000);
    }
    const snap = JSON.parse(JSON.stringify(room.snapshot())) as ReturnType<Room['snapshot']>;
    const room2 = Room.restore(snap, clock, () => 'bot-seed');
    const a2 = fake('a2');
    expect(room2.resume(a.last('joined')!.token, a2)).toBe(true);
    expect(room2.summary().players).toBe(3);
    // 사람이 체크·콜만 해도 봇 덕분에 핸드가 끝나고 다음 핸드까지 간다
    const startNo = room2.match!.hand!.handNo;
    for (let i = 0; i < 200 && room2.match!.handNo <= startNo; i++) {
      const h = room2.match!.hand!;
      if (!h.result && h.toAct === 0) room2.act(a2, a2.view()!.legal!.canCheck ? { type: 'check' } : { type: 'call' });
      else clock.advance(2_000);
    }
    expect(room2.match!.handNo).toBe(startNo + 1);
  });

  it('대기방 상태도 되살아나고, 옛 저장본(설정 필드 없음)도 기본값으로 채운다', () => {
    const clock = fakeClock();
    const room = new Room('WAIT1', SETTINGS, clock, () => 's', '금요 홀덤', '1234');
    const a = fake('a');
    room.join(a, '1234');
    const snap = room.snapshot();
    (snap as { settings: unknown }).settings = { showEquity: false, showCoach: true };
    const room2 = Room.restore(JSON.parse(JSON.stringify(snap)), clock, () => 's');
    expect(room2.summary()).toMatchObject({ title: '금요 홀덤', locked: true, status: 'waiting', players: 1 });
    expect(room2.settings).toEqual({ ...DEFAULT_ROOM_SETTINGS, showEquity: false, showCoach: true });
    const a2 = fake('a2');
    expect(room2.resume(a.last('joined')!.token, a2)).toBe(true);
    expect(a2.last('room')).toMatchObject({ you: 0, host: 0, players: ['a'] });
  });
});

describe('방 설정 (D-042)', () => {
  it('시작 칩·블라인드·상승 주기·제한 시간이 엔진 설정과 차례 타이머에 반영된다', () => {
    const { room, cs, clock } = setup(3, { ...SETTINGS, startingStack: 20_000, startingBB: 200, blindHands: null, turnSeconds: 15 });
    const ms = cs[0]!.last('matchStart')!;
    expect(ms.stacks).toEqual([20_000, 20_000, 20_000]);
    expect(ms.config).toMatchObject({ startingStack: 20_000, handsPerLevel: null, blindLevels: expect.arrayContaining([[100, 200]]) });
    expect(room.match!.hand!.bb).toBe(200);
    const turn = cs[0]!.last('turn')!;
    expect(turn.ms).toBe(15_000);
    expect(turn.deadline).toBe(clock.now() + 15_000);
    // 15초 뒤 시간 초과로 처리된다
    const before = room.match!.hand!.log.length;
    clock.advance(15_000);
    expect(room.match!.hand!.log.length).toBe(before + 1);
  });

  it('무제한 시간: 타이머가 없고, 연결이 끊긴 사람의 차례만 30초 뒤 처리된다', () => {
    const { room, cs, clock } = setup(3, { ...SETTINGS, turnSeconds: null });
    expect(cs[0]!.last('turn')?.deadline).toBeNull();
    const before = room.match!.hand!.log.length;
    clock.advance(120_000);
    expect(room.match!.hand!.log.length).toBe(before);
    const actor = room.match!.hand!.toAct!;
    room.disconnect(cs[actor]!);
    clock.advance(TURN_MS);
    expect(room.match!.hand!.log.length).toBe(before + 1);
  });

  it('최대 인원과 관전 금지', () => {
    const clock = fakeClock();
    const room = new Room('R2', { ...SETTINGS, maxPlayers: 2, allowSpectators: false }, clock, () => 's');
    const a = fake('a');
    const b = fake('b');
    const c = fake('c');
    room.join(a);
    room.join(b);
    expect(room.join(c)).toContain('꽉 찼습니다');
    expect(room.summary().max).toBe(2);
    // 인원보다 작게 줄이기는 거절
    room.setSettings(a, { ...SETTINGS, maxPlayers: 2 });
    room.start(a);
    const d = fake('d');
    const room2 = new Room('R3', { ...SETTINGS, maxPlayers: 5, allowSpectators: false }, clock, () => 's');
    room2.join(a);
    room2.join(b);
    room2.start(a);
    expect(room2.join(d)).toContain('관전');
  });
});

describe('다시 연결·관전·채팅·보여주기·봇 (D-040)', () => {
  it('정원 초과 관전자는 비밀번호를 확인하고 게임 중 재접속·서버 복구 후에도 관전한다', () => {
    const clock = fakeClock();
    const room = new Room('WATCH', { ...SETTINGS, maxPlayers: 2 }, clock, () => 's', '잠긴 방', '1234');
    const host = fake('host'), other = fake('other'), watch = fake('watch');
    room.join(host); room.join(other, '1234'); room.start(host);
    expect(room.join(watch, '0000')).toContain('비밀번호');
    expect(room.join(watch, '1234')).toBe(2);
    const token = watch.last('joined')!.token;
    expect(watch.last('matchStart')!.spectator).toBe(true);
    room.disconnect(watch);
    const back = fake('back');
    expect(room.resume(token, back)).toBe(true);
    expect(back.last('room')!.observers?.[2]).toBe(true);
    expect(back.view()).toBeNull();
    const restored = Room.restore(JSON.parse(JSON.stringify(room.snapshot())), fakeClock(), () => 'new');
    const again = fake('again');
    expect(restored.resume(token, again)).toBe(true);
    expect(restored.summary()).toMatchObject({ players: 2, spectators: 1 });
    expect(again.last('matchStart')!.spectator).toBe(true);
    expect(again.events().filter((e) => e.t === 'hole').every((e) => e.t === 'hole' && e.card === HIDDEN_CARD)).toBe(true);
    restored.kick(again, again.last('room')!.memberIds[0]!);
    expect(again.last('error')!.message).toContain('방장');
  });

  it('관전자는 빈자리로 직접 참가하며 관전 인원이 설정·봇 정원을 늘리지 않는다', () => {
    const room = new Room('WATCH', { ...SETTINGS, maxPlayers: 2 }, fakeClock(), () => 's');
    const host = fake('host'), other = fake('other'), watch = fake('watch'), watch2 = fake('watch2');
    room.join(host); room.join(other); room.join(watch); room.join(watch2);
    room.takeSeat(watch);
    expect(watch.last('error')!.message).toContain('빈자리');
    room.leave(other);
    room.setSettings(host, { ...SETTINGS, maxPlayers: 2 });
    expect(room.settings.maxPlayers).toBe(2);
    room.addBot(host, 'easy');
    expect(room.summary()).toMatchObject({ players: 2, spectators: 2 });
    room.removeBot(host, host.last('room')!.bots.findIndex(Boolean));
    room.takeSeat(watch);
    expect(room.summary()).toMatchObject({ players: 2, spectators: 1 });
    room.start(host);
    expect(room.match!.n).toBe(2);
    expect(watch.last('matchStart')!.spectator).not.toBe(true);
    expect(watch2.last('matchStart')!.spectator).toBe(true);
    room.kick(host, host.last('room')!.memberIds[2]!);
    expect(watch2.last('kicked')).toBeDefined();
    expect(room.summary().spectators).toBe(0);
  });

  it('게임 중 빈자리를 신청해도 현재 게임의 카드나 행동 권한을 받지 않는다', () => {
    const { room, cs } = setup(3, { ...SETTINGS, maxPlayers: 3 });
    const watch = fake('watch'); room.join(watch);
    room.leave(cs[2]!);
    room.takeSeat(watch);
    expect(watch.last('room')!.observers?.at(-1)).toBe(false);
    expect(watch.last('room')!.seated.at(-1)).toBe(false);
    expect(watch.last('matchStart')!.spectator).toBe(true);
    const before = JSON.stringify(room.match);
    room.act(watch, { type: 'allin' });
    expect(JSON.stringify(room.match)).toBe(before);
    expect(room.summary().players).toBe(3);
  });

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

  it('최강 봇 9명: 6인에서 10인으로 확장하고 진행·복구한다', () => {
    const clock = fakeClock();
    const room = new Room('MASTER', SETTINGS, clock, () => 'master-room');
    const me = fake('me');
    room.join(me);
    room.setSettings(me, { ...SETTINGS, maxPlayers: 6 });
    for (let i = 0; i < 5; i++) room.addBot(me, 'master');
    expect(room.snapshot().members.filter((m) => m.bot?.difficulty === 'master')).toHaveLength(5);
    room.setSettings(me, { ...SETTINGS, maxPlayers: 10 });
    expect(room.settings.maxPlayers).toBe(10);
    for (let i = 0; i < 4; i++) room.addBot(me, 'master');
    expect(room.snapshot().members).toHaveLength(10);
    room.start(me);
    for (let i = 0; i < 1000 && !room.match!.hand!.result; i++) {
      if (room.match!.hand!.toAct === 0) {
        const v = me.view();
        if (v?.legal) room.act(me, { type: v.legal.canCheck ? 'check' : 'call' });
        else clock.advance(100);
      } else clock.advance(100);
    }
    expect(room.match!.hand!.result).not.toBeNull();
    const restored = Room.restore(JSON.parse(JSON.stringify(room.snapshot())), fakeClock(), () => 'restore');
    expect(restored.snapshot().members.filter((m) => m.bot?.difficulty === 'master')).toHaveLength(9);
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

describe('방장 강퇴', () => {
  function waiting() {
    const clock = fakeClock();
    const room = new Room('KICK1', SETTINGS, clock, () => 'kick-seed');
    const cs = [fake('방장'), fake('같은이름'), fake('같은이름')];
    cs.forEach((c) => room.join(c));
    return { room, cs, clock };
  }

  it('방장만 가능하며 자신을 강퇴할 수 없고 공개 ID와 비밀 토큰은 다르다', () => {
    const { room, cs } = waiting();
    const [host, a, b] = cs as [Fake, Fake, Fake];
    const ids = host.last('room')!.memberIds;
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => /^[0-9a-f]{16}$/.test(id))).toBe(true);
    expect(JSON.stringify(host.last('room'))).not.toContain(a.last('joined')!.token);
    room.kick(a, ids[2]!);
    expect(a.last('error')?.message).toMatch(/방장만/);
    room.kick(host, ids[0]!);
    expect(host.last('error')?.message).toMatch(/자신/);
    expect(room.snapshot().members).toHaveLength(3);
    expect(b.last('kicked')).toBeUndefined();
  });

  it('목록이 이동해도 지정한 ID만 강퇴하고 재접속 토큰을 무효화한다', () => {
    const { room, cs } = waiting();
    const [host, a, b] = cs as [Fake, Fake, Fake];
    const id = host.last('room')!.memberIds[2]!;
    const token = b.last('joined')!.token;
    room.leave(a);
    room.kick(host, id);
    expect(b.last('kicked')).toEqual({ type: 'kicked', roomId: 'KICK1' });
    expect(host.last('room')!.players).toEqual(['방장']);
    expect(room.resume(token, fake('재접속'))).toBe(false);
    room.join(b); // 강퇴는 영구 차단이 아니다
    expect(host.last('room')!.memberIds[1]).not.toBe(id);
    room.kick(host, id);
    expect(host.last('error')?.message).toMatch(/이미/);
    expect(room.snapshot().members).toHaveLength(2);
  });

  it('게임 중 현재 차례의 참가자를 퇴장시키고 남은 핸드를 계속 진행한다', () => {
    const { room, cs } = setup(3);
    if (room.match!.hand!.toAct === 0) room.act(cs[0]!, { type: 'call' });
    const seat = room.match!.hand!.toAct!;
    expect(seat).not.toBe(0);
    const id = cs[0]!.last('room')!.memberIds[seat]!;
    room.kick(cs[0]!, id);
    expect(cs[seat]!.last('kicked')).toBeDefined();
    expect(room.match!.left[seat]).toBe(true);
    expect(room.match!.hand!.folded[seat]).toBe(true);
    expect(room.match!.hand!.toAct).not.toBe(seat);
    playOut(room, cs);
    expect(room.match!.hand!.result).not.toBeNull();
  });

  it('헤즈업 상대를 강퇴하면 게임이 정상 종료되고 관전 강퇴는 패 상태를 바꾸지 않는다', () => {
    const { room, cs } = setup(2);
    const watcher = fake('관전자');
    room.join(watcher);
    const before = JSON.stringify(room.match);
    room.kick(cs[0]!, cs[0]!.last('room')!.memberIds[2]!);
    expect(watcher.last('kicked')).toBeDefined();
    expect(JSON.stringify(room.match)).toBe(before);
    room.kick(cs[0]!, cs[0]!.last('room')!.memberIds[1]!);
    expect(room.status).toBe('ended');
    expect(room.match!.winner).toBe(0);
  });

  it('연결이 끊긴 참가자를 강퇴하면 유예 타이머와 복구에서도 제거된다', () => {
    const { room, cs, clock } = waiting();
    const token = cs[1]!.last('joined')!.token;
    const id = cs[0]!.last('room')!.memberIds[1]!;
    room.disconnect(cs[1]!);
    room.kick(cs[0]!, id);
    clock.advance(RECONNECT_GRACE_MS + 1);
    expect(room.snapshot().members).toHaveLength(2);
    const restored = Room.restore(JSON.parse(JSON.stringify(room.snapshot())), fakeClock());
    expect(restored.resume(token, fake('복구'))).toBe(false);
    expect(restored.snapshot().members.map((m) => m.id)).toEqual(room.snapshot().members.map((m) => m.id));
    const legacy = room.snapshot();
    legacy.members.forEach((m) => delete m.id);
    expect(Room.restore(legacy, fakeClock()).snapshot().members.every((m) => /^[0-9a-f]{16}$/.test(m.id!))).toBe(true);
  });

  it('방장 승계 뒤에는 새 방장만 강퇴할 수 있으며 AI도 강퇴할 수 있다', () => {
    const { room, cs } = waiting();
    room.addBot(cs[0]!, 'easy');
    const botId = cs[0]!.last('room')!.memberIds[3]!;
    room.leave(cs[0]!);
    room.kick(cs[0]!, botId);
    expect(cs[0]!.last('error')?.message).toMatch(/방장만/);
    room.kick(cs[1]!, botId);
    expect(room.snapshot().members.some((m) => m.bot)).toBe(false);
  });
});

describe('공개 서버 악용 방지 (D-052)', () => {
  /** 두 사람이 매번 올인해 토너먼트를 끝낸다 */
  function playToEnd(room: Room, cs: Fake[], clock: ReturnType<typeof fakeClock>) {
    for (let i = 0; i < 500 && room.status === 'playing'; i++) {
      const h = room.match!.hand;
      if (h && !h.result && h.toAct !== null) room.act(cs[h.toAct]!, { type: 'allin' });
      else clock.advance(NEXT_HAND_MS);
    }
    expect(room.status).toBe('ended');
  }

  it('같은 계정은 한 방에 한 자리만 (탭 두 개로 두 자리 차지 방지), 손님끼리는 이름이 같아도 된다', () => {
    const room = new Room('U', SETTINGS, fakeClock(), () => 's');
    expect(room.join(Object.assign(fake('kim'), { userId: 7 }))).toBe(0);
    expect(room.join(Object.assign(fake('kim'), { userId: 7 }))).toMatch(/이미 이 방에/);
    expect(room.join(Object.assign(fake('lee'), { userId: 8 }))).toBe(1);
    expect(room.join(fake('손님'))).toBe(2);
    expect(room.join(fake('손님'))).toBe(3);
  });

  it('비밀번호 잠금은 틀린 사람(IP)에게만: 남이 일부러 5번 틀려도 친구는 들어온다', () => {
    const clock = fakeClock();
    const room = new Room('L', SETTINGS, clock, () => 's', '비밀 방', '0427');
    expect(room.join(fake('host'))).toBe(0);
    for (let i = 0; i < 5; i++) expect(room.join(Object.assign(fake('troll'), { ip: '1.1.1.1' }), '9999')).toMatch(/틀렸습니다/);
    expect(room.join(Object.assign(fake('troll'), { ip: '1.1.1.1' }), '0427')).toMatch(/잠시 막혔/);
    expect(room.join(Object.assign(fake('friend'), { ip: '2.2.2.2' }), '0427')).toBe(1);
    clock.advance(60_001);
    expect(room.join(Object.assign(fake('troll'), { ip: '1.1.1.1' }), '0427')).toBe(2);
  });

  it('칩 선물이 오간 토너먼트는 랭킹 훅에 넣지 않는다 (부계정으로 칩 몰아주기 방지), 저장·복구해도 유지', () => {
    // 선물 없는 게임은 평소처럼 랭킹에 들어간다
    const plain = setup(2);
    let rated = 0;
    plain.room.hooks = { matchEnded: () => rated++ };
    playToEnd(plain.room, plain.cs, plain.clock);
    expect(rated).toBe(1);

    const { room, cs, clock } = setup(2);
    let gifted = 0;
    let hands = 0;
    playOut(room, cs);
    room.donate(cs[0]!, 1, 500);
    expect(room.snapshot().gifted).toBe(true);
    // 서버를 다시 띄워도 표시가 남는다
    const back = Room.restore(JSON.parse(JSON.stringify(room.snapshot())), clock, () => 's');
    for (const [i, c] of cs.entries()) expect(back.resume(room.snapshot().members[i]!.token, c)).toBe(true);
    back.hooks = { matchEnded: () => gifted++, handEnded: () => hands++ };
    playToEnd(back, cs, clock);
    expect(gifted).toBe(0);
    expect(hands).toBeGreaterThan(0); // 핸드 통계는 그대로 쌓인다
  });
});

describe('덱 시드는 서버 밖으로 나가지 않는다', () => {
  it('시드를 알면 엔진 코드로 모든 카드를 재현할 수 있으므로 어떤 메시지에도 담기지 않는다', () => {
    const SEED = 'secret-seed-7f3a';
    const clock = fakeClock();
    const room = new Room('R', SETTINGS, clock, () => SEED);
    const cs = [fake('A'), fake('B'), fake('C')];
    for (const c of cs) room.join(c);
    room.addBot(cs[0]!, 'easy');
    room.start(cs[0]!);
    const late = fake('late'); // 게임 중 들어온 사람(관전 스냅샷 경로)
    room.join(late);
    for (let k = 0; k < 3 && room.status === 'playing'; k++) {
      for (let i = 0; i < 200 && !room.match!.hand!.result; i++) {
        const h = room.match!.hand!;
        const c = cs[h.toAct!];
        if (c) room.act(c, c.view()!.legal!.canCheck ? { type: 'check' } : { type: 'call' });
        else clock.advance(5_000); // 봇 차례
      }
      clock.advance(NEXT_HAND_MS);
    }
    expect(cs[0]!.records().length).toBeGreaterThan(0);
    for (const x of [...cs, late]) {
      expect(JSON.stringify(x.inbox)).not.toContain(SEED);
      expect(x.last('matchStart')).not.toHaveProperty('seed');
    }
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
