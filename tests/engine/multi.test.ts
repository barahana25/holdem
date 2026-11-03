import { describe, expect, it } from 'vitest';
import { type Card, parseCards } from '../../src/engine/cards';
import { fullDeck } from '../../src/engine/deck';
import { type Action, applyAction, createMatch, DEFAULT_CONFIG, getLegalActions, type MatchConfig, startHand } from '../../src/engine/game';
import {
  applyMultiAction,
  computePots,
  canRebuy,
  createMultiMatch,
  declineRebuy,
  donateMulti,
  endMultiMatch,
  getMultiLegal,
  leaveMulti,
  rebuyMulti,
  type MEvent,
  type MLegal,
  type MMatchState,
  multiTotalChips,
  startMultiHand,
} from '../../src/engine/multi';
import { createRng, type Rng } from '../../src/engine/rng';

const FLAT: MatchConfig = { startingStack: 10_000, blindLevels: [[50, 100]], handsPerLevel: null };

/** 버튼 왼쪽부터 두 바퀴 돌리는 배분 순서에 맞춰 덱을 쌓는다 */
function multiDeck(n: number, button: number, holes: Record<number, string>, board = '', seated?: boolean[]): Card[] {
  const ok = (s: number) => seated?.[s] ?? true;
  const order: number[] = [];
  for (let k = 1; k <= n; k++) if (ok((button + k) % n)) order.push((button + k) % n);
  const fixed = new Map(Object.entries(holes).map(([s, h]) => [Number(s), parseCards(h)]));
  const bd = parseCards(board);
  const used = new Set([...[...fixed.values()].flat(), ...bd]);
  const filler = fullDeck().filter((c) => !used.has(c));
  const take = () => filler.shift()!;
  const deck: Card[] = [];
  for (const i of [0, 1]) for (const s of order) deck.push(fixed.get(s)?.[i] ?? take());
  deck.push(take(), bd[0] ?? take(), bd[1] ?? take(), bd[2] ?? take(), take(), bd[3] ?? take(), take(), bd[4] ?? take());
  return [...deck, ...filler];
}

function randomAction(l: MLegal, rng: Rng): Action {
  const o: Action[] = [];
  if (l.canFold && rng.next() < 0.6) o.push({ type: 'fold' });
  if (l.canCheck) o.push({ type: 'check' }, { type: 'check' });
  if (l.canCall) o.push({ type: 'call' }, { type: 'call' });
  if (l.canRaise) o.push({ type: 'raise', to: l.minRaiseTo! }, { type: 'raise', to: l.minRaiseTo! + rng.int(l.maxRaiseTo! - l.minRaiseTo! + 1) });
  if (l.canAllIn && rng.next() < 0.15) o.push({ type: 'allin' });
  return o[rng.int(o.length)]!;
}

function play(m: MMatchState, acts: Action[]): { m: MMatchState; events: MEvent[] } {
  const events: MEvent[] = [];
  for (const a of acts) {
    const r = applyMultiAction(m, m.hand!.toAct!, a);
    m = r.state;
    events.push(...r.events);
  }
  return { m, events };
}

describe('다인원 엔진 — 포지션', () => {
  it('6명: 버튼 왼쪽이 SB·BB, 프리플랍은 UTG부터, 플랍은 SB부터', () => {
    let m = createMultiMatch(FLAT, 'pos', 6, { firstButton: 2 });
    const r = startMultiHand(m);
    m = r.state;
    const h = m.hand!;
    expect([h.button, h.sbSeat, h.bbSeat]).toEqual([2, 3, 4]);
    expect(h.toAct).toBe(5);
    expect(r.events.filter((e) => e.t === 'blind').map((e) => e.t === 'blind' && [e.seat, e.amount])).toEqual([[3, 50], [4, 100]]);
    // 첫 카드는 SB(버튼 왼쪽)부터
    const holes = r.events.filter((e) => e.t === 'hole');
    expect(holes.map((e) => e.t === 'hole' && e.seat).slice(0, 6)).toEqual([3, 4, 5, 0, 1, 2]);
    // 모두 콜, BB 체크 → 플랍은 SB(3)부터
    m = play(m, [{ type: 'call' }, { type: 'call' }, { type: 'call' }, { type: 'call' }, { type: 'call' }, { type: 'check' }]).m;
    expect(m.hand!.street).toBe('flop');
    expect(m.hand!.toAct).toBe(3);
  });

  it('3명: 버튼이 UTG (BB 다음)', () => {
    const m = startMultiHand(createMultiMatch(FLAT, 'p3', 3, { firstButton: 0 })).state;
    expect([m.hand!.sbSeat, m.hand!.bbSeat, m.hand!.toAct]).toEqual([1, 2, 0]);
  });

  it('2명: 헤즈업 규칙 (버튼 = SB, 프리플랍 먼저, 플랍 이후 나중)', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'hu', 2, { firstButton: 1 })).state;
    expect([m.hand!.sbSeat, m.hand!.bbSeat, m.hand!.toAct]).toEqual([1, 0, 1]);
    m = play(m, [{ type: 'call' }, { type: 'check' }]).m;
    expect(m.hand!.toAct).toBe(0);
  });

  it('버튼은 탈락자를 건너뛰고 시계 방향으로 이동한다', () => {
    let m = createMultiMatch(FLAT, 'move', 4, { firstButton: 0, stacks: [10_000, 10_000, 10_000, 10_000] });
    m = { ...m, out: [false, true, false, false], stacks: [10_000, 0, 10_000, 10_000] };
    const r = startMultiHand(m);
    expect(r.state.hand!.button).toBe(0);
    expect(r.state.hand!.sbSeat).toBe(2);
    expect(r.state.hand!.inHand).toEqual([true, false, true, true]);
    let m2 = r.state;
    m2 = play(m2, [{ type: 'fold' }, { type: 'fold' }]).m;
    expect(m2.hand!.result).not.toBeNull();
    expect(startMultiHand(m2).state.hand!.button).toBe(2);
  });
});

describe('다인원 엔진 — 사이드 팟', () => {
  it('세 명 올인 (1,000 / 3,000 / 5,000): 메인은 가장 강한 숏스택, 사이드는 두 번째, 초과분은 반환', () => {
    // 버튼 0 → SB 1, BB 2, UTG 0. 0이 가장 강하고(AA) 1이 다음(KK), 2가 가장 약함
    const deck = multiDeck(3, 0, { 0: 'As Ad', 1: 'Ks Kd', 2: '7c 2h' }, '9s 8d 4c 3h Jc');
    let m = createMultiMatch(FLAT, 'side', 3, { firstButton: 0, stacks: [1_000, 3_000, 5_000], deckFor: () => deck });
    m = startMultiHand(m).state;
    // 0·1이 올인하면 2(BB)는 더 올릴 상대가 없으므로 올인이 아니라 콜만 할 수 있다
    m = play(m, [{ type: 'allin' }, { type: 'allin' }]).m;
    expect(getMultiLegal(m.hand!)).toMatchObject({ canRaise: false, canAllIn: false, callAmount: 2_900 });
    const { m: end, events } = play(m, [{ type: 'call' }]);
    const r = end.hand!.result!;
    expect(r.endedBy).toBe('showdown');
    expect(events.some((e) => e.t === 'betReturned')).toBe(false);
    expect(r.pots.map((p) => [p.amount, p.winners])).toEqual([[3_000, [0]], [4_000, [1]]]);
    expect(end.stacks).toEqual([3_000, 4_000, 2_000]);
    expect(end.out).toEqual([false, false, false]);
    expect(multiTotalChips(end)).toBe(9_000);
  });

  it('computePots: 폴드한 사람 칩은 들어가지만 자격은 없다', () => {
    const pots = computePots([500, 2_000, 2_000, 800], [false, false, false, true], [true, true, true, true]);
    expect(pots).toEqual([
      { amount: 500 * 4, eligible: [0, 1, 2] },
      { amount: 1_500 * 2 + 300, eligible: [1, 2] },
    ]);
  });

  it('찹: 홀수 칩은 버튼 왼쪽에 가까운 승자부터', () => {
    // 보드가 로열 스트레이트 플러시 → 셋 다 비김. 팟 = 100·3 + ... 홀수 만들기 위해 SB 50만 내고 폴드
    const deck = multiDeck(4, 0, { 0: '2c 3d', 2: '4c 5d', 3: '6c 7d' }, 'As Ks Qs Js Ts');
    let m = createMultiMatch(FLAT, 'chop', 4, { firstButton: 0, deckFor: () => deck });
    m = startMultiHand(m).state;
    // UTG(3) 콜, 버튼(0) 콜, SB(1) 폴드(50 남김), BB(2) 체크 → 팟 350
    m = play(m, [{ type: 'call' }, { type: 'call' }, { type: 'fold' }, { type: 'check' }]).m;
    for (let i = 0; i < 9 && !m.hand!.result; i++) m = play(m, [{ type: 'check' }]).m;
    const r = m.hand!.result!;
    expect(r.pot).toBe(350);
    // 승자 순서: 버튼 왼쪽부터 2, 3, 0 → 117, 117, 116
    expect(r.pots[0]!.winners).toEqual([2, 3, 0]);
    expect(r.pots[0]!.shares).toEqual([117, 117, 116]);
  });
});

describe('다인원 엔진 — 레이즈 규칙', () => {
  it('불완전 올인 레이즈는 이미 행동한 사람의 레이즈 기회를 다시 열지 않는다', () => {
    // UTG(0)가 300으로 레이즈, 1은 350 올인(불완전), BB(3)는 아직 → 레이즈 가능, 0은 콜/폴드만
    let m = createMultiMatch(FLAT, 'inc', 4, { firstButton: 1, stacks: [10_000, 10_000, 350, 10_000] });
    // 버튼 1 → SB 2, BB 3, UTG 0
    m = startMultiHand(m).state;
    expect(m.hand!.toAct).toBe(0);
    m = play(m, [{ type: 'raise', to: 300 }, { type: 'call' }]).m; // 0 레이즈, 버튼 1 콜
    // SB(2): 스택 350 중 50 냈음 → 올인 to 350 (증가분 50 < 200, 불완전)
    m = play(m, [{ type: 'allin' }]).m;
    expect(m.hand!.toAct).toBe(3);
    expect(getMultiLegal(m.hand!).canRaise).toBe(true); // BB는 아직 행동 안 함
    m = play(m, [{ type: 'call' }]).m;
    expect(m.hand!.toAct).toBe(0);
    const l = getMultiLegal(m.hand!);
    expect(l.canRaise).toBe(false);
    expect(l.callAmount).toBe(50);
  });

  it('최소 레이즈 미만은 거부된다', () => {
    const m = startMultiHand(createMultiMatch(FLAT, 'min', 5, { firstButton: 0 })).state;
    expect(() => applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 150 })).toThrow(/최소 레이즈/);
    expect(() => applyMultiAction(m, (m.hand!.toAct! + 1) % 5, { type: 'call' })).toThrow(/차례가 아니다/);
  });
});

describe('다인원 엔진 — 퇴장', () => {
  it('차례가 아닌 사람이 나가면 즉시 폴드, 한 명만 남으면 그 사람이 팟을 가져간다', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'leave', 3, { firstButton: 0 })).state;
    // 차례: 버튼 0 (UTG). 1(SB)이 나간다
    let r = leaveMulti(m, 1);
    m = r.state;
    expect(m.left[1]).toBe(true);
    expect(m.hand!.folded[1]).toBe(true);
    expect(m.hand!.toAct).toBe(0);
    expect(r.events.at(-1)).toEqual({ t: 'playerOut', seat: 1, reason: 'left' });
    // 0이 폴드하면 2(BB) 혼자 → 콜되지 않은 BB 50은 돌려받고, 팟 100 (SB 50 + BB 50) → +50
    m = play(m, [{ type: 'fold' }]).m;
    expect(m.hand!.result!.winners).toEqual([2]);
    expect(m.hand!.result!.pot).toBe(100);
    expect(m.hand!.result!.deltas).toEqual([0, -50, 50]);
    // 2명 남은 매치는 계속, 한 명이 더 나가면 매치 종료
    r = leaveMulti(m, 0);
    expect(r.state.winner).toBe(2);
    expect(r.events.some((e) => e.t === 'matchEnd')).toBe(true);
  });

  it('자기 차례에 나가면 폴드로 처리되고 다음 사람에게 넘어간다', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'leave2', 4, { firstButton: 0 })).state;
    const first = m.hand!.toAct!;
    m = leaveMulti(m, first).state;
    expect(m.hand!.folded[first]).toBe(true);
    expect(m.hand!.toAct).toBe((first + 1) % 4);
  });
});

describe('다인원 엔진 — 칩 선물 (D-041)', () => {
  it('핸드 사이: 스택이 옮겨지고 총량은 그대로, 다음 핸드는 바뀐 스택으로 시작한다', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'gift', 3, { firstButton: 0 })).state;
    // 모두 체크·콜로 핸드를 끝낸다
    while (!m.hand!.result) m = play(m, [getMultiLegal(m.hand!).canCheck ? { type: 'check' } : { type: 'call' }]).m;
    const before = m.stacks.slice();
    const total = multiTotalChips(m);
    const r = donateMulti(m, 0, 2, 1_500);
    expect(r.events).toEqual([{ t: 'donate', from: 0, to: 2, amount: 1_500, stacks: [before[0]! - 1_500, before[1]!, before[2]! + 1_500] }]);
    expect(multiTotalChips(r.state)).toBe(total);
    const next = startMultiHand(r.state);
    expect(next.state.hand!.stacksStart).toEqual(r.events[0]!.t === 'donate' ? r.events[0].stacks : []);
  });

  it('탈락한 사람에게 BB 이상 주면 다음 핸드부터 다시 참가한다 (탈락자는 줄 수 없다)', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'revive', 2, { firstButton: 0 })).state;
    m = play(m, [{ type: 'allin' }, { type: 'call' }]).m;
    const busted = m.stacks.indexOf(0);
    const rich = 1 - busted;
    expect(m.winner).toBe(rich); // 리바이가 없으니 매치는 끝난 상태 — 끝난 매치에는 못 준다
    expect(() => donateMulti(m, rich, busted, 1_000)).toThrow();
    // 리바이 1회 설정이면 매치가 안 끝나므로 선물로 살릴 수 있다
    let m2 = startMultiHand(createMultiMatch({ ...FLAT, rebuys: 1 }, 'revive2', 3, { firstButton: 0 })).state;
    for (let i = 0; i < 20 && !m2.hand!.result; i++) m2 = play(m2, [{ type: 'allin' }]).m;
    const b2 = m2.stacks.indexOf(0);
    expect(b2).toBeGreaterThanOrEqual(0);
    const giver = m2.stacks.indexOf(Math.max(...m2.stacks));
    expect(() => donateMulti(m2, b2, giver, 100)).toThrow(); // 탈락자는 못 준다
    expect(() => donateMulti(m2, giver, b2, 50)).toThrow(); // BB(100) 미만은 못 살린다
    const r = donateMulti(m2, giver, b2, 1_000);
    expect(r.state.out[b2]).toBe(false);
    expect(r.state.stacks[b2]).toBe(1_000);
    const next = startMultiHand(r.state).state;
    expect(next.hand!.inHand[b2]).toBe(true);
  });

  it('거절: 자기 자신, 빅 블라인드보다 적게 남기기, 0 이하, 핸드에 살아 있는 사람', () => {
    const m0 = createMultiMatch(FLAT, 'gift2', 3, { firstButton: 0 });
    expect(() => donateMulti(m0, 0, 0, 100)).toThrow();
    expect(() => donateMulti(m0, 0, 1, 10_000 - 99)).toThrow(); // 100(BB)은 남겨야 한다
    expect(donateMulti(m0, 0, 1, 10_000 - 100).state.stacks).toEqual([100, 19_900, 10_000]);
    expect(() => donateMulti(m0, 0, 1, 0)).toThrow();
    expect(() => donateMulti(m0, 0, 1, 2.5)).toThrow();
    const m = startMultiHand(m0).state;
    expect(() => donateMulti(m, 0, 1, 100)).toThrow(); // 둘 다 핸드에 살아 있다
  });

  it('핸드 중: 폴드한 두 사람 사이에만 가능하고, 핸드가 끝나면 그 스택이 유지된다', () => {
    let m = startMultiHand(createMultiMatch(FLAT, 'gift3', 4, { firstButton: 0 })).state;
    // 버튼 0 → UTG는 3? 4명: SB 1, BB 2, UTG 3, 그 다음 0. 처음 두 명(3, 0)이 폴드
    const a = m.hand!.toAct!;
    m = play(m, [{ type: 'fold' }]).m;
    const b = m.hand!.toAct!;
    m = play(m, [{ type: 'fold' }]).m;
    expect(() => donateMulti(m, a, m.hand!.toAct!, 500)).toThrow(); // 받는 사람이 살아 있다
    const total = multiTotalChips(m);
    const r = donateMulti(m, a, b, 500);
    m = r.state;
    expect(m.hand!.stacks[a]).toBe(10_000 - 500);
    expect(m.hand!.stacks[b]).toBe(10_000 + 500);
    expect(multiTotalChips(m)).toBe(total);
    while (!m.hand!.result) m = play(m, [getMultiLegal(m.hand!).canCheck ? { type: 'check' } : { type: 'call' }]).m;
    expect(m.stacks[a]).toBe(10_000 - 500);
    expect(m.stacks[b]).toBe(10_000 + 500);
    expect(multiTotalChips(m)).toBe(total);
  });
});

describe('다인원 엔진 — 런잇 트와이스 (D-042)', () => {
  it('프리플랍 올인 둘: 보드를 두 번 깔고 팟을 반씩, 총량 보존, 첫 보드에 홀수 칩', () => {
    const cfg: MatchConfig = { ...FLAT, startingStack: 10_001, runItTwice: true };
    let m = startMultiHand(createMultiMatch(cfg, 'rit', 2, { firstButton: 0 })).state;
    const total = multiTotalChips(m);
    m = play(m, [{ type: 'allin' }, { type: 'call' }]).m;
    const h = m.hand!;
    expect(h.result).toBeTruthy();
    expect(h.board).toHaveLength(5);
    expect(h.board2).toHaveLength(5);
    expect(new Set([...h.board, ...h.board2!]).size).toBe(10);
    expect(h.result!.second).toHaveLength(2);
    expect(h.result!.pots).toHaveLength(2);
    expect(h.result!.pots[0]!.amount + h.result!.pots[1]!.amount).toBe(h.result!.pot);
    expect(h.result!.pots[0]!.amount - h.result!.pots[1]!.amount).toBeLessThanOrEqual(1);
    expect(multiTotalChips(m)).toBe(total);
    const won = h.result!.won.reduce((a, b) => a + b, 0);
    expect(won).toBe(h.result!.pot);
  });

  it('턴에서 올인이면 리버만 두 번, 쇼다운까지 간 보통 핸드는 두 번째 보드가 없다', () => {
    const cfg: MatchConfig = { ...FLAT, runItTwice: true };
    let m = startMultiHand(createMultiMatch(cfg, 'rit2', 2, { firstButton: 0 })).state;
    // 프리플랍 콜·체크, 플랍 체크·체크, 턴 올인·콜
    m = play(m, [{ type: 'call' }, { type: 'check' }, { type: 'check' }, { type: 'check' }, { type: 'check' }, { type: 'check' }]).m;
    expect(m.hand!.street).toBe('river');
    m = play(m, [{ type: 'allin' }, { type: 'call' }]).m; // 리버에서 올인 → 보드가 다 깔려 있으니 한 번만
    expect(m.hand!.board2).toBeNull();
    expect(m.hand!.result!.pots).toHaveLength(1);
  });
});

describe('다인원 엔진 — 다시 사기·캐시 게임 (D-042)', () => {
  it('리바이 1회: 탈락해도 다시 살 수 있는 동안은 우승자가 없고, 거절하면 끝난다', () => {
    const cfg: MatchConfig = { ...FLAT, rebuys: 1 };
    let m = startMultiHand(createMultiMatch(cfg, 'rb', 2, { firstButton: 0 })).state;
    m = play(m, [{ type: 'allin' }, { type: 'call' }]).m;
    const busted = m.stacks.indexOf(0);
    expect(m.out[busted]).toBe(true);
    expect(m.winner).toBeNull();
    expect(canRebuy(m, busted)).toBe(true);
    const r = rebuyMulti(m, busted);
    expect(r.events).toEqual([{ t: 'rebuy', seat: busted, amount: 10_000, stacks: r.state.stacks }]);
    expect(r.state.out[busted]).toBe(false);
    expect(canRebuy(r.state, busted)).toBe(false); // 횟수 소진 (아직 탈락도 아님)
    expect(() => rebuyMulti(r.state, busted)).toThrow();
    // 거절 경로
    const d = declineRebuy(m, busted);
    expect(d.state.winner).toBe(1 - busted);
    expect(d.events).toEqual([{ t: 'matchEnd', winner: 1 - busted }]);
  });

  it('캐시 게임: 무제한 리바이, 방장이 끝내면 칩이 많은 사람이 1등', () => {
    const cfg: MatchConfig = { ...FLAT, mode: 'cash' };
    let m = startMultiHand(createMultiMatch(cfg, 'cash', 3, { firstButton: 0 })).state;
    while (!m.hand!.result) m = play(m, [getMultiLegal(m.hand!).canCheck ? { type: 'check' } : { type: 'call' }]).m;
    expect(() => endMultiMatch(startMultiHand(m).state)).toThrow(); // 핸드 중에는 못 끝냄
    const e = endMultiMatch(m);
    const rich = m.stacks.indexOf(Math.max(...m.stacks));
    expect(e.state.winner).toBe(rich);
    expect(e.events).toEqual([{ t: 'matchEnd', winner: rich }]);
  });
});

describe('다인원 엔진 — 무작위 대량 진행', () => {
  for (const n of [2, 3, 6, 10]) {
    it(`${n}명: 칩 보존, 합법 행동만, 매치가 한 명의 우승으로 끝난다`, () => {
      const rng = createRng(`fuzz-${n}`);
      for (let game = 0; game < 4; game++) {
        let m = createMultiMatch({ startingStack: 3_000, blindLevels: [[50, 100], [100, 200], [200, 400]], handsPerLevel: 5 }, `fz-${n}-${game}`, n);
        const total = multiTotalChips(m);
        let hands = 0;
        while (m.winner === null && hands < 400) {
          m = startMultiHand(m).state;
          hands++;
          let guard = 0;
          while (!m.hand!.result) {
            expect(++guard).toBeLessThan(200);
            const h = m.hand!;
            expect(multiTotalChips(m)).toBe(total);
            const l = getMultiLegal(h);
            m = applyMultiAction(m, h.toAct!, randomAction(l, rng)).state;
          }
          expect(multiTotalChips(m)).toBe(total);
          for (const x of m.stacks) expect(x).toBeGreaterThanOrEqual(0);
        }
        expect(m.winner).not.toBeNull();
        expect(m.stacks[m.winner!]).toBe(total);
      }
    });
  }
});

describe('2명일 때 1대1 엔진과 똑같다', () => {
  it('같은 덱·같은 행동이면 매 핸드 스택이 같다', () => {
    const rng = createRng('cross');
    for (let game = 0; game < 6; game++) {
      const seed = `x-${game}`;
      const decks = new Map<number, Card[]>();
      const deckFor = (handNo: number) => {
        if (!decks.has(handNo)) {
          const d = fullDeck();
          for (let i = d.length - 1; i > 0; i--) {
            const j = rng.int(i + 1);
            [d[i], d[j]] = [d[j]!, d[i]!];
          }
          decks.set(handNo, d);
        }
        return decks.get(handNo)!;
      };
      let hu = createMatch(DEFAULT_CONFIG, seed, { firstDealer: 0, deckFor });
      let mm = createMultiMatch(DEFAULT_CONFIG, seed, 2, { firstButton: 0, deckFor });
      for (let hand = 0; hand < 60 && hu.winner === null; hand++) {
        hu = startHand(hu).state;
        mm = startMultiHand(mm).state;
        while (!hu.hand!.result) {
          const s = hu.hand!.toAct!;
          expect(mm.hand!.toAct).toBe(s);
          const l = getLegalActions(hu.hand!);
          const ml = getMultiLegal(mm.hand!);
          expect({ ...ml, seat: 0 }).toEqual({ ...l, seat: 0 });
          const a = randomAction({ ...l, seat: s }, rng);
          hu = applyAction(hu, s, a).state;
          mm = applyMultiAction(mm, s, a).state;
        }
        expect(mm.hand!.result).not.toBeNull();
        expect(mm.stacks).toEqual([...hu.stacks]);
      }
      expect(mm.winner).toBe(hu.winner);
    }
  });
});
