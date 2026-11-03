import type { Card } from './cards';
import type { Rng } from './rng';

export function fullDeck(): Card[] {
  return Array.from({ length: 52 }, (_, i) => i);
}

/** Fisher–Yates, 제자리 셔플 */
export function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}

export function shuffledDeck(rng: Rng): Card[] {
  return shuffle(fullDeck(), rng);
}

/** 이미 쓰인 카드를 뺀 나머지 (승률 계산용) */
export function remainingCards(used: Iterable<Card>): Card[] {
  const taken = new Set(used);
  return fullDeck().filter((c) => !taken.has(c));
}
