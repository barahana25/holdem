import { type Card, RANK_A, rankOf, suitOf } from '../cards';
import { Category, type HandScore, makeScore, WHEEL_TOP } from './score';

// 단순 조합 탐색 판별기 (D-005의 대안 1)
// 읽기 쉬운 정답 기준(오라클). 빠른 판별기를 교차 검증하는 데 쓴다.

/** 5장 판정: 정렬 → 같은 랭크 묶기 → 플러시/스트레이트 확인 */
export function evaluate5(cards: readonly Card[]): HandScore {
  const ranks = cards.map(rankOf).sort((a, b) => b - a);
  const isFlush = cards.every((c) => suitOf(c) === suitOf(cards[0]!));

  // 랭크별 개수 → (개수 내림차순, 랭크 내림차순)으로 정렬한 묶음
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  let straightTop = -1;
  if (groups.length === 5) {
    if (ranks[0]! - ranks[4]! === 4) straightTop = ranks[0]!;
    // 휠: A를 1로 취급
    else if (ranks[0] === RANK_A && ranks[1] === 3 && ranks[4] === 0) straightTop = WHEEL_TOP;
  }

  if (isFlush && straightTop >= 0) return makeScore(Category.StraightFlush, [straightTop]);

  const orderedRanks = groups.map((g) => g[0]);
  const shape = groups.map((g) => g[1]).join('');
  if (shape === '41') return makeScore(Category.Quads, orderedRanks);
  if (shape === '32') return makeScore(Category.FullHouse, orderedRanks);
  if (isFlush) return makeScore(Category.Flush, ranks);
  if (straightTop >= 0) return makeScore(Category.Straight, [straightTop]);
  if (shape === '311') return makeScore(Category.Trips, orderedRanks);
  if (shape === '221') return makeScore(Category.TwoPair, orderedRanks);
  if (shape === '2111') return makeScore(Category.OnePair, orderedRanks);
  return makeScore(Category.HighCard, ranks);
}

/** n장(5~7) 중 5장 조합을 모두 판정해 가장 강한 패를 고른다 */
export function bestFiveNaive(cards: readonly Card[]): { score: HandScore; five: Card[] } {
  if (cards.length < 5) throw new Error('카드가 5장 이상 필요하다');
  let best = -1;
  let bestFive: Card[] = [];
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!];
            const s = evaluate5(five);
            if (s > best) {
              best = s;
              bestFive = five;
            }
          }
  return { score: best, five: bestFive };
}

export function evaluateNaive(cards: readonly Card[]): HandScore {
  return bestFiveNaive(cards).score;
}
