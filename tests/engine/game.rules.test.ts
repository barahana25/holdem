import { describe, expect, it } from 'vitest';
import { cardToString, parseCards } from '../../src/engine/cards';
import {
  type Action,
  applyAction,
  createMatch,
  DEFAULT_CONFIG,
  type GameEvent,
  getLegalActions,
  type MatchState,
  type Seat,
  startHand,
  toPlayerView,
  totalChips,
} from '../../src/engine/game';
import { stackDeck } from './gameHelpers';

/** 행동을 순서대로 적용하고 상태와 전체 이벤트를 돌려준다 */
function play(m: MatchState, ...steps: [Seat, Action][]): { m: MatchState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  const total = totalChips(m);
  for (const [seat, action] of steps) {
    const r = applyAction(m, seat, action);
    m = r.state;
    events.push(...r.events);
    expect(totalChips(m)).toBe(total);
  }
  return { m, events };
}

/** 좌석 0이 딜러(SB)인 첫 핸드 */
function newHand(opts: Parameters<typeof createMatch>[2] = {}) {
  const m = createMatch(DEFAULT_CONFIG, 'rules', { firstDealer: 0, ...opts });
  return startHand(m);
}

const call: Action = { type: 'call' };
const check: Action = { type: 'check' };
const fold: Action = { type: 'fold' };
const raise = (to: number): Action => ({ type: 'raise', to });

describe('블라인드와 행동 순서 (헤즈업)', () => {
  it('딜러가 SB 250, 상대가 BB 500을 내고 프리플랍은 딜러가 먼저 행동', () => {
    const { state, events } = newHand();
    const h = state.hand!;
    expect(h.dealer).toBe(0);
    expect(h.bets).toEqual([250, 500]);
    expect(h.stacks).toEqual([49_750, 49_500]);
    expect(h.toAct).toBe(0);
    expect(events.filter((e) => e.t === 'blind')).toEqual([
      { t: 'blind', seat: 0, kind: 'sb', amount: 250, allIn: false },
      { t: 'blind', seat: 1, kind: 'bb', amount: 500, allIn: false },
    ]);
  });

  it('홀카드는 BB부터 한 장씩 교대로 배분된다', () => {
    const { events } = newHand();
    const holes = events.filter((e) => e.t === 'hole').map((e) => e.seat);
    expect(holes).toEqual([1, 0, 1, 0]);
  });

  it('SB가 콜해도 BB에게 체크/레이즈 기회(옵션)가 있다', () => {
    const { m } = play(newHand().state, [0, call]);
    expect(m.hand!.toAct).toBe(1);
    const legal = getLegalActions(m.hand!);
    expect(legal.canCheck).toBe(true);
    expect(legal.canRaise).toBe(true);
    expect(legal.minRaiseTo).toBe(1000);
  });

  it('플랍 이후에는 비딜러(BB)가 먼저 행동하고, 번 카드 1장 뒤 보드가 공개된다', () => {
    const { m, events } = play(newHand().state, [0, call], [1, check]);
    expect(m.hand!.street).toBe('flop');
    expect(m.hand!.board).toHaveLength(3);
    expect(m.hand!.toAct).toBe(1);
    expect(m.hand!.pot).toBe(1000);
    const order = events.map((e) => e.t);
    expect(order.slice(order.indexOf('collect'))).toEqual(['collect', 'burn', 'street']);
  });

  it('딜러 버튼은 핸드마다 교대한다', () => {
    let m = newHand().state;
    m = applyAction(m, 0, fold).state;
    m = startHand(m).state;
    expect(m.hand!.dealer).toBe(1);
    expect(m.hand!.bets).toEqual([500, 250]);
    expect(m.hand!.toAct).toBe(1);
  });

  it('잘못된 차례와 불가능한 행동은 거부한다', () => {
    const m = newHand().state;
    expect(() => applyAction(m, 1, call)).toThrow();
    expect(() => applyAction(m, 0, check)).toThrow();
    const after = play(m, [0, call]).m;
    expect(() => applyAction(after, 1, fold)).toThrow(); // 체크할 수 있으면 폴드 불가
  });
});

describe('최소 레이즈', () => {
  it('프리플랍 첫 레이즈는 최소 1,000 (BB 500 + 증가분 500)', () => {
    const m = newHand().state;
    expect(getLegalActions(m.hand!).minRaiseTo).toBe(1000);
    expect(() => applyAction(m, 0, raise(999))).toThrow();
  });

  it('1,500으로 레이즈하면 다음 리레이즈 최소는 2,500 (증가분 1,000 유지)', () => {
    const { m } = play(newHand().state, [0, raise(1500)]);
    expect(getLegalActions(m.hand!).minRaiseTo).toBe(2500);
    expect(() => applyAction(m, 1, raise(2400))).toThrow();
    const { m: m2 } = play(m, [1, raise(2500)]);
    expect(getLegalActions(m2.hand!).minRaiseTo).toBe(3500);
  });

  it('플랍 첫 베팅 최소는 BB, 2,000 베팅 후 최소 레이즈는 4,000', () => {
    const { m } = play(newHand().state, [0, call], [1, check]);
    const legal = getLegalActions(m.hand!);
    expect(legal.isBet).toBe(true);
    expect(legal.minRaiseTo).toBe(500);
    const { m: m2, events } = play(m, [1, raise(2000)]);
    expect(events.find((e) => e.t === 'action')).toMatchObject({ kind: 'bet', amount: 2000, to: 2000 });
    expect(getLegalActions(m2.hand!).minRaiseTo).toBe(4000);
  });
});

describe('올인과 초과분 반환', () => {
  it('칩 많은 쪽 올인을 칩 적은 쪽이 콜하면 초과분을 돌려준다', () => {
    const r = newHand({ stacks: [50_000, 3_000] });
    const { m, events } = play(r.state, [0, { type: 'allin' }], [1, call]);
    expect(events).toContainEqual({ t: 'betReturned', seat: 0, amount: 47_000 });
    expect(m.hand!.board).toHaveLength(5); // 남은 보드 자동 공개
    expect(m.hand!.result!.endedBy).toBe('showdown');
    expect(m.hand!.result!.pot).toBe(6_000);
    expect(m.stacks[0] + m.stacks[1]).toBe(53_000);
  });

  it('상대가 올인하면 레이즈할 수 없고 콜/폴드만 가능', () => {
    const r = newHand({ stacks: [50_000, 3_000] });
    const { m } = play(r.state, [0, call], [1, { type: 'allin' }]);
    const legal = getLegalActions(m.hand!);
    expect(legal.canRaise).toBe(false);
    expect(legal.callAmount).toBe(2_500);
  });

  it('최소 레이즈 미만 올인은 이미 행동한 상대에게 레이즈를 다시 열지 않는다', () => {
    // 좌석 1이 딜러(SB, 2,000칩). 플랍에서 좌석 0이 1,000 베팅 → 좌석 1이 1,500 올인(증가분 500 < 1,000)
    const r = newHand({ firstDealer: 1, stacks: [50_000, 2_000] });
    const { m } = play(r.state, [1, call], [0, check], [0, raise(1000)], [1, { type: 'allin' }]);
    const last = m.hand!.log.at(-1)!;
    expect(last).toMatchObject({ kind: 'raise', to: 1500, allIn: true });
    const legal = getLegalActions(m.hand!);
    expect(legal.canRaise).toBe(false);
    expect(legal.canCall).toBe(true);
    expect(legal.callAmount).toBe(500);
  });

  it('완전 레이즈 올인이면 상대가 다시 레이즈할 수 있다 (상대에게 칩이 남아 있을 때)', () => {
    const r = newHand({ firstDealer: 1, stacks: [50_000, 20_000] });
    const { m } = play(r.state, [1, call], [0, check], [0, raise(1000)], [1, raise(5000)]);
    expect(getLegalActions(m.hand!).canRaise).toBe(true);
  });

  it('BB가 블라인드보다 칩이 적으면 가진 만큼 내고 올인, SB는 콜/폴드만', () => {
    const r = newHand({ stacks: [50_000, 300] });
    expect(r.events).toContainEqual({ t: 'blind', seat: 1, kind: 'bb', amount: 300, allIn: true });
    const legal = getLegalActions(r.state.hand!);
    expect(legal.callAmount).toBe(50);
    expect(legal.canRaise).toBe(false);
  });

  it('SB가 SB보다 적게 갖고 있으면 올인, 행동 없이 초과분 반환 후 쇼다운', () => {
    const r = newHand({ stacks: [200, 50_000] });
    expect(r.state.hand!.toAct).toBeNull();
    expect(r.events).toContainEqual({ t: 'betReturned', seat: 1, amount: 300 });
    expect(r.state.hand!.result!.pot).toBe(400);
  });

  it('양쪽 모두 블라인드로 올인되면 행동 없이 바로 쇼다운', () => {
    const r = newHand({ stacks: [250, 500] });
    expect(r.state.hand!.result).not.toBeNull();
    expect(r.state.hand!.board).toHaveLength(5);
  });
});

describe('핸드 종료', () => {
  it('폴드: 콜되지 않은 레이즈는 돌려받고 상대가 팟을 가져간다', () => {
    const { m, events } = play(newHand().state, [0, raise(3000)], [1, fold]);
    expect(events).toContainEqual({ t: 'betReturned', seat: 0, amount: 2500 });
    expect(m.hand!.result).toMatchObject({ endedBy: 'fold', winner: 0, pot: 1000, deltas: [500, -500] });
    expect(m.stacks).toEqual([50_500, 49_500]);
  });

  it('쇼다운: 높은 족보가 팟을 가져가고 최종 5장을 기록한다', () => {
    const deck = stackDeck('Kc Kd', 'As Ah', '2s 7d 9c Jh 3s');
    const r = newHand({ deckFor: () => deck });
    const { m, events } = play(r.state, [0, call], [1, check], [1, check], [0, check], [1, check], [0, check], [1, check], [0, check]);
    const res = m.hand!.result!;
    expect(res.endedBy).toBe('showdown');
    expect(res.winner).toBe(0);
    expect(res.deltas).toEqual([500, -500]);
    expect(res.bestFive![0].map(cardToString).sort()).toEqual(['As', 'Ah', 'Jh', '9c', '7d'].sort());
    expect(events.filter((e) => e.t === 'street').map((e) => e.t === 'street' && e.street)).toEqual(['flop', 'turn', 'river']);
  });

  it('찹: 팟을 반씩 나눈다', () => {
    const deck = stackDeck('2c 3d', '4c 5h', 'Th Js Qd Kc Ah');
    const r = newHand({ deckFor: () => deck });
    const { m } = play(r.state, [0, raise(2000)], [1, call], [1, check], [0, check], [1, check], [0, check], [1, check], [0, check]);
    expect(m.hand!.result).toMatchObject({ winner: 'split', won: [2000, 2000], deltas: [0, 0] });
  });

  it('한쪽 칩이 0이 되면 매치가 끝나고 새 핸드를 시작할 수 없다', () => {
    const deck = stackDeck('7c 2d', 'As Ah', 'Ks Kd 9c 4h 3s');
    const r = newHand({ stacks: [50_000, 50_000], deckFor: () => deck });
    const { m, events } = play(r.state, [0, { type: 'allin' }], [1, call]);
    expect(m.winner).toBe(0);
    expect(m.stacks).toEqual([100_000, 0]);
    expect(events.at(-1)).toEqual({ t: 'matchEnd', winner: 0 });
    expect(() => startHand(m)).toThrow();
  });
});

describe('블라인드 상승', () => {
  it('10핸드마다 다음 레벨로 오른다', () => {
    let m = createMatch(DEFAULT_CONFIG, 'levels', { firstDealer: 0 });
    const seen: number[] = [];
    for (let i = 0; i < 21; i++) {
      m = startHand(m).state;
      seen.push(m.hand!.bb);
      const s = m.hand!.toAct!;
      m = applyAction(m, s, fold).state;
    }
    expect(seen.slice(0, 10).every((b) => b === 500)).toBe(true);
    expect(seen.slice(10, 20).every((b) => b === 600)).toBe(true);
    expect(seen[20]).toBe(800);
  });

  it('상승을 끄면 계속 같은 블라인드', () => {
    let m = createMatch({ ...DEFAULT_CONFIG, handsPerLevel: null }, 'flat');
    for (let i = 0; i < 15; i++) {
      m = startHand(m).state;
      expect(m.hand!.bb).toBe(500);
      m = applyAction(m, m.hand!.toAct!, fold).state;
    }
  });
});

describe('결정론과 정보 은닉', () => {
  it('같은 시드 + 같은 행동이면 이벤트가 완전히 같다', () => {
    const run = () => {
      const r = startHand(createMatch(DEFAULT_CONFIG, 'same-seed'));
      const s = r.state.hand!.toAct!;
      const r2 = applyAction(r.state, s, call);
      return JSON.stringify([...r.events, ...r2.events]);
    };
    expect(run()).toBe(run());
  });

  it('입력 상태를 바꾸지 않는다 (불변)', () => {
    const before = newHand().state;
    const snapshot = JSON.stringify(before.hand);
    applyAction(before, 0, raise(2000));
    expect(JSON.stringify(before.hand)).toBe(snapshot);
  });

  it('PlayerView에는 상대 홀카드와 덱이 없다', () => {
    const deck = stackDeck('Kc Kd', 'As Ah');
    const { state } = newHand({ deckFor: () => deck });
    const view = toPlayerView(state, 1);
    expect(view.hole).toEqual(parseCards('Kc Kd'));
    const json = JSON.stringify(view);
    expect(json).not.toContain('deck');
    expect(json).not.toContain('seed');
    // 상대 카드 번호가 어디에도 등장하지 않는다 (hole·board 외 숫자 필드와 겹치지 않게 카드 배열만 검사)
    const cardArrays = [view.hole, view.board].flat();
    for (const c of parseCards('As Ah')) expect(cardArrays).not.toContain(c);
    expect(Object.keys(view)).not.toContain('opponentHole');
    expect(view.legal).toBeNull(); // 좌석 1의 차례가 아니다
    expect(toPlayerView(state, 0).legal).not.toBeNull();
  });
});
