import { describe, expect, it } from 'vitest';
import { formatCards } from '../../src/engine/cards';
import { shuffledDeck } from '../../src/engine/deck';
import { Category, categoryOf, evaluate5, evaluateFast, evaluateNaive, isRoyal } from '../../src/engine/evaluator';
import { createRng } from '../../src/engine/rng';

describe('빠른 판별기 ↔ 단순 판별기 교차 검증', () => {
  for (const n of [5, 6, 7]) {
    it(`무작위 ${n}장 30,000핸드에서 같은 점수`, () => {
      const rng = createRng(`crosscheck-${n}`);
      for (let i = 0; i < 30_000; i++) {
        const cards = shuffledDeck(rng).slice(0, n);
        const fast = evaluateFast(cards);
        const naive = evaluateNaive(cards);
        if (fast !== naive) throw new Error(`불일치 ${formatCards(cards)}: fast=${fast} naive=${naive}`);
      }
    });
  }
});

describe('5장 전체 2,598,960조합', () => {
  // 알려진 5장 포커 족보 분포
  const expected = {
    royal: 4,
    [Category.StraightFlush]: 36,
    [Category.Quads]: 624,
    [Category.FullHouse]: 3744,
    [Category.Flush]: 5108,
    [Category.Straight]: 10200,
    [Category.Trips]: 54912,
    [Category.TwoPair]: 123552,
    [Category.OnePair]: 1098240,
    [Category.HighCard]: 1302540,
  };

  it('족보별 개수와 서로 다른 점수 7,462개가 정확하다', () => {
    const counts: Record<string, number> = {};
    const distinct = new Set<number>();
    const five = [0, 0, 0, 0, 0];
    for (let a = 0; a < 52; a++)
      for (let b = a + 1; b < 52; b++)
        for (let c = b + 1; c < 52; c++)
          for (let d = c + 1; d < 52; d++)
            for (let e = d + 1; e < 52; e++) {
              five[0] = a; five[1] = b; five[2] = c; five[3] = d; five[4] = e;
              const s = evaluateFast(five, 5);
              distinct.add(s);
              const key = isRoyal(s) ? 'royal' : String(categoryOf(s));
              counts[key] = (counts[key] ?? 0) + 1;
            }
    expect(counts).toEqual(Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v])));
    expect(distinct.size).toBe(7462);
  }, 60_000);

  it('5장 판정 함수(evaluate5)도 무작위 샘플에서 같은 결과', () => {
    const rng = createRng('five');
    for (let i = 0; i < 20_000; i++) {
      const cards = shuffledDeck(rng).slice(0, 5);
      expect(evaluate5(cards)).toBe(evaluateFast(cards));
    }
  });
});
