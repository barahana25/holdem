import { describe, expect, it } from 'vitest';
import { type Card, parseCards } from '../../src/engine/cards';
import { fullDeck } from '../../src/engine/deck';
import type { Action, MatchConfig } from '../../src/engine/game';
import { applyMultiAction, createMultiMatch, type MMatchState, startMultiHand } from '../../src/engine/multi';
import { ACHIEVEMENT_MAP, ACHIEVEMENTS, handAchievements, matchAchievements } from '../../src/online/achievements';

const FLAT: MatchConfig = { startingStack: 10_000, blindLevels: [[50, 100]], handsPerLevel: null };

function deckFor(n: number, button: number, holes: Record<number, string>, board: string): Card[] {
  const order = Array.from({ length: n }, (_, k) => (button + 1 + k) % n);
  const fixed = new Map(Object.entries(holes).map(([s, h]) => [Number(s), parseCards(h)]));
  const bd = parseCards(board);
  const used = new Set([...[...fixed.values()].flat(), ...bd]);
  const filler = fullDeck().filter((c) => !used.has(c));
  const take = () => filler.shift()!;
  const deck: Card[] = [];
  for (const i of [0, 1]) for (const s of order) deck.push(fixed.get(s)?.[i] ?? take());
  deck.push(take(), bd[0]!, bd[1]!, bd[2]!, take(), bd[3]!, take(), bd[4]!);
  return [...deck, ...filler];
}

function play(m: MMatchState, acts: Action[]): MMatchState {
  for (const a of acts) m = applyMultiAction(m, m.hand!.toAct!, a).state;
  return m;
}

describe('업적 판정', () => {
  it('목록: 키가 겹치지 않고 모두 설명이 있다', () => {
    expect(new Set(ACHIEVEMENTS.map((a) => a.key)).size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.every((a) => a.title && a.desc && a.icon)).toBe(true);
    expect(ACHIEVEMENT_MAP.get('royal')?.title).toBe('로열 플러시');
  });

  it('로열 플러시 + 올인으로 이기면 첫 팟·올인 승부·포카드 이상·로열·대박 팟', () => {
    const deck = deckFor(2, 0, { 0: 'As Ks', 1: '2c 2d' }, 'Qs Js Ts 3h 4d');
    let m = startMultiHand(createMultiMatch(FLAT, 'ach', 2, { firstButton: 0, deckFor: () => deck })).state;
    m = play(m, [{ type: 'allin' }, { type: 'call' }]);
    const keys = handAchievements(m.hand!, 0, 1);
    expect(keys).toEqual(expect.arrayContaining(['first_pot', 'allin_win', 'quads', 'royal', 'big_pot']));
    expect(handAchievements(m.hand!, 1, 1)).toEqual([]);
  });

  it('하이카드로 20BB 이상 팟을 폴드로 가져가면 블러프 성공', () => {
    const deck = deckFor(2, 0, { 0: '7c 2d', 1: 'Ah Kh' }, 'Qs 9h 4c 3s 8d');
    let m = startMultiHand(createMultiMatch(FLAT, 'bluff', 2, { firstButton: 0, deckFor: () => deck })).state;
    // 프리플랍 콜·체크 → 플랍에서 상대 체크, 내가 2,000 베팅, 상대 폴드 (팟 2,200 이상 ≥ 20BB)
    m = play(m, [{ type: 'raise', to: 1000 }, { type: 'call' }, { type: 'check' }, { type: 'raise', to: 1500 }, { type: 'fold' }]);
    expect(m.hand!.result!.endedBy).toBe('fold');
    expect(handAchievements(m.hand!, 0, 1)).toEqual(expect.arrayContaining(['first_pot', 'bluff']));
  });

  it('매치: 우승·역전승·풀 테이블·단골', () => {
    expect(matchAchievements({ won: true, n: 10, minStackRatio: 0.15, totalMatches: 10 })).toEqual(['first_win', 'comeback', 'full_table', 'regular']);
    expect(matchAchievements({ won: false, n: 3, minStackRatio: 0.1, totalMatches: 2 })).toEqual([]);
    expect(matchAchievements({ won: true, n: 3, minStackRatio: 0.5, totalMatches: 1 })).toEqual(['first_win']);
  });
});
