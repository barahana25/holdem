import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import { applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, type MatchState, startHand } from '../../src/engine/game';
import { applyStep, expandEvents, initialVisual, runoutStart, stepDuration, type VisualState, type VisualStep } from '../../src/ui/director/visual';
import { stackDeck } from '../engine/gameHelpers';

// 연출 감독: 엔진 이벤트를 따라가면 화면 상태가 엔진 상태와 같은 곳에 도착해야 한다

function run(steps: VisualStep[], v: VisualState): VisualState {
  return steps.reduce(applyStep, v);
}

function setup(revealOpponent = false) {
  const deck = stackDeck('Kc Kd', 'As Ah', '2s 7d 9c Jh 3s');
  let m: MatchState = createMatch(DEFAULT_CONFIG, 'visual', { firstDealer: 0, deckFor: () => deck });
  const r = startHand(m);
  m = r.state;
  const v = run(expandEvents(r.events, { revealOpponent }), initialVisual(m.stacks));
  return { m, v };
}

function step(m: MatchState, v: VisualState, seat: 0 | 1, a: Parameters<typeof applyAction>[2], revealOpponent = false) {
  const r = applyAction(m, seat, a);
  return { m: r.state, v: run(expandEvents(r.events, { revealOpponent }), v), events: r.events as GameEvent[] };
}

describe('연출 감독', () => {
  it('배분 후: 홀카드 4장, 내 카드만 앞면, 블라인드 칩이 베팅 위치로', () => {
    const { v } = setup();
    const holes = v.cards.filter((c) => c.loc.at === 'hole');
    expect(holes).toHaveLength(4);
    expect(holes.filter((c) => c.faceUp).map((c) => c.loc.at === 'hole' && c.loc.seat)).toEqual([0, 0]);
    expect(v.bets).toEqual([250, 500]);
    expect(v.stacks).toEqual([49_750, 49_500]);
    expect(v.chips.map((c) => c.loc).sort()).toEqual(['bet0', 'bet1']);
  });

  it('칩 많은 쪽 올인을 상대가 올인 콜하면 배지·기록의 올인 금액은 실제로 걸린 금액 (초과분 반환 뒤)', () => {
    const deck = stackDeck('Kc Kd', 'As Ah', '2s 7d 9c Jh 3s');
    let m: MatchState = createMatch(DEFAULT_CONFIG, 'visual', { firstDealer: 0, deckFor: () => deck, stacks: [50_000, 3_000] });
    const r = startHand(m);
    m = r.state;
    let v = run(expandEvents(r.events, { revealOpponent: false }), initialVisual(m.stacks));
    ({ m, v } = step(m, v, 0, { type: 'allin' }));
    expect(v.badges[0]?.text).toBe('올인 50,000');
    ({ m, v } = step(m, v, 1, { type: 'call' }));
    expect(v.log.filter((l) => l.kind === 'act' && l.seat === 0 && l.tone === 'allin').at(-1)?.text).toBe('올인 3,000');
  });

  it('상대가 접어서 돌려받은 올인은 금액을 바꾸지 않는다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'allin' }));
    ({ m, v } = step(m, v, 1, { type: 'fold' }));
    expect(v.log.filter((l) => l.kind === 'act' && l.seat === 0 && l.tone === 'allin').at(-1)?.text).toBe('올인 50,000');
  });

  it('관전 모드면 상대 카드도 앞면', () => {
    const { v } = setup(true);
    expect(v.cards.filter((c) => c.loc.at === 'hole' && c.faceUp)).toHaveLength(4);
  });

  it('콜·체크 후 플랍: 칩이 팟으로 모이고 번 1장, 보드 3장이 뒤집힌다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'call' }));
    ({ m, v } = step(m, v, 1, { type: 'check' }));
    expect(v.pot).toBe(1000);
    expect(v.bets).toEqual([0, 0]);
    expect(v.cards.filter((c) => c.loc.at === 'burn')).toHaveLength(1);
    const board = v.cards.filter((c) => c.loc.at === 'board');
    expect(board.map((c) => c.card)).toEqual(parseCards('2s 7d 9c'));
    expect(board.every((c) => c.faceUp)).toBe(true);
    expect(v.street).toBe('flop');
    expect(v.log.at(-1)).toMatchObject({ kind: 'street' });
  });

  it('폴드: 카드가 뒷면으로 버림 더미에 가고, 팟 칩이 승자 쪽으로 날아간다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'raise', to: 2000 }));
    const r = applyAction(m, 1, { type: 'fold' });
    m = r.state;
    const steps = expandEvents(r.events, { revealOpponent: false });
    // award 단계 직후: 팟 칩이 승자 좌석으로 날아가는 중 (다음 단계에서 스택에 흡수된다)
    const atAward = run(steps.slice(0, steps.findIndex((s) => s.kind === 'engine' && s.event.t === 'award') + 1), v);
    expect(atAward.chips.filter((c) => c.loc === 'seat0').reduce((s, c) => s + c.amount, 0)).toBe(1000);
    v = run(steps, v);
    const mucked = v.cards.filter((c) => c.loc.at === 'muck');
    expect(mucked).toHaveLength(2);
    expect(mucked.every((c) => !c.faceUp)).toBe(true);
    expect(v.stacks).toEqual(m.stacks);
    expect(v.result?.winner).toBe(0);
  });

  it('쇼다운: 승자의 최종 5장만 강조되고, 화면 스택이 엔진과 같아진다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'allin' }));
    ({ m, v } = step(m, v, 1, { type: 'call' }));
    const hl = v.cards.filter((c) => c.highlight).map((c) => c.card).sort((a, b) => a - b);
    expect(hl).toEqual(parseCards('As Ah Jh 9c 7d').sort((a, b) => a - b));
    expect(v.cards.filter((c) => c.loc.at === 'hole').every((c) => c.faceUp)).toBe(true);
    expect(v.stacks).toEqual(m.stacks);
    expect(v.matchWinner).toBe(0);
  });

  it('정리 단계: 모든 카드가 덱으로 돌아가고 칩이 사라진다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'raise', to: 2000 }));
    ({ v } = step(m, v, 1, { type: 'fold' }));
    v = applyStep(v, { kind: 'cleanup' });
    expect(v.cards.every((c) => c.loc.at === 'deck' && !c.faceUp)).toBe(true);
    expect(v.chips).toEqual([]);
  });

  // ── 올인·승리 연출 (D-054) ──
  it('올인 런아웃: 보드를 깔기 전에 상대 카드를 공개하고, 보드는 한 장씩(revealOne) 뒤집는다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'allin' }));
    expect(v.allIn).toEqual([true, false]);
    const r = applyAction(m, 1, { type: 'call' });
    const steps = expandEvents(r.events, { revealOpponent: false });
    const firstStreet = steps.findIndex((s) => s.kind === 'engine' && s.event.t === 'street');
    expect(steps[firstStreet - 1]).toEqual({ kind: 'revealHole', seat: 1 });
    expect(steps.filter((s) => s.kind === 'revealOne').map((s) => (s.kind === 'revealOne' ? s.index : -1))).toEqual([0, 1, 2, 3, 4]);
    expect(steps.some((s) => s.kind === 'revealBoard')).toBe(false);
    // 플랍 한 장은 턴·리버보다 짧다
    expect(stepDuration({ kind: 'revealOne', index: 0 })).toBeLessThan(stepDuration({ kind: 'revealOne', index: 4 }));
    // 한 장씩 뒤집힌다
    const upTo = (k: number) => run(steps.slice(0, k + 1), v).cards.filter((c) => c.loc.at === 'board' && c.faceUp).length;
    const idx = steps.map((s, i) => (s.kind === 'revealOne' ? i : -1)).filter((i) => i >= 0);
    expect(idx.map(upTo)).toEqual([1, 2, 3, 4, 5]);
    const end = run(steps, v);
    expect(end.allIn).toEqual([true, true]);
    expect(end.stacks).toEqual(r.state.stacks);
    // 올인 쇼다운 승리 = 큰 승리, award 단계가 더 길다
    expect(end.lastWin).toMatchObject({ seats: [0], amount: 100_000, big: true });
    const award = steps.find((s) => s.kind === 'engine' && s.event.t === 'award')!;
    expect(stepDuration(award, end)).toBeGreaterThan(stepDuration(award));
  });

  it('체크·콜로 간 쇼다운은 런아웃이 아니고, 작은 팟은 큰 승리가 아니다', () => {
    let { m, v } = setup();
    ({ m, v } = step(m, v, 0, { type: 'call' }));
    ({ m, v } = step(m, v, 1, { type: 'check' }));
    for (let i = 0; i < 6 && !m.hand!.result; i++) ({ m, v } = step(m, v, m.hand!.toAct!, { type: 'check' }));
    expect(m.hand!.result).toBeTruthy();
    expect(v.allIn).toEqual([false, false]);
    expect(v.lastWin).toMatchObject({ amount: 1000, big: false });
    // 정리하면 승리 연출 상태가 비워진다
    expect(applyStep(v, { kind: 'cleanup' }).lastWin).toBeNull();
  });

  it('런아웃 판별: 마지막 행동 뒤 행동 없이 보드가 깔리고 쇼다운이 오는 경우만', () => {
    const t = (ts: string[]) => runoutStart(ts.map((t) => ({ t })));
    expect(t(['action', 'collect', 'burn', 'street', 'burn', 'street', 'showdown', 'award'])).toBe(3);
    expect(t(['action', 'action', 'showdown', 'award'])).toBe(-1);
    expect(t(['action', 'collect', 'burn', 'street'])).toBe(-1);
    expect(t(['blind', 'blind', 'hole', 'burn', 'street', 'showdown'])).toBe(3 + 1);
  });
});
