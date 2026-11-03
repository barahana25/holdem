import { RANK_A, rankLabel } from '../cards';

// HandScore = category << 20 | r1 << 16 | r2 << 12 | r3 << 8 | r4 << 4 | r5  (D-004)
// 큰 값이 강한 패. r1..r5는 비교 순서대로 나열한 랭크, 쓰지 않는 자리는 0.
export type HandScore = number;

export const Category = {
  HighCard: 0,
  OnePair: 1,
  TwoPair: 2,
  Trips: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  Quads: 7,
  StraightFlush: 8,
} as const;
export type Category = (typeof Category)[keyof typeof Category];

/** 카테고리별로 의미 있는 랭크 개수 */
const SIGNIFICANT = [5, 4, 3, 3, 1, 5, 2, 2, 1] as const;

export const CATEGORY_NAMES = [
  '하이카드',
  '원페어',
  '투페어',
  '트리플',
  '스트레이트',
  '플러시',
  '풀하우스',
  '포카드',
  '스트레이트 플러시',
] as const;
export const ROYAL_NAME = '로열 스트레이트 플러시';

/** 휠(A-2-3-4-5)의 최고 랭크는 5 (rank 3) */
export const WHEEL_TOP = 3;

export function makeScore(category: number, ranks: readonly number[]): HandScore {
  let s = category;
  for (let i = 0; i < 5; i++) s = (s << 4) | (ranks[i] ?? 0);
  return s;
}

export const categoryOf = (score: HandScore): Category => (score >>> 20) as Category;

export function ranksOf(score: HandScore): number[] {
  const n = SIGNIFICANT[categoryOf(score)]!;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((score >>> (16 - 4 * i)) & 0xf);
  return out;
}

export function isRoyal(score: HandScore): boolean {
  return categoryOf(score) === Category.StraightFlush && ranksOf(score)[0] === RANK_A;
}

/** 10단계 족보 이름 (로열 포함) */
export function handName(score: HandScore): string {
  return isRoyal(score) ? ROYAL_NAME : CATEGORY_NAMES[categoryOf(score)]!;
}

/** 0 = 하이카드 … 9 = 로열 스트레이트 플러시 (과제의 10단계) */
export function handRankLevel(score: HandScore): number {
  return isRoyal(score) ? 9 : categoryOf(score);
}

/** 사람이 읽는 설명: "원페어 9, 킥커 A-7-6", "풀하우스 Q-9" */
export function describeScore(score: HandScore): string {
  const r = ranksOf(score).map(rankLabel);
  switch (categoryOf(score)) {
    case Category.HighCard:
      return `하이카드 ${r.join('-')}`;
    case Category.OnePair:
      return `원페어 ${r[0]}, 킥커 ${r.slice(1).join('-')}`;
    case Category.TwoPair:
      return `투페어 ${r[0]}-${r[1]}, 킥커 ${r[2]}`;
    case Category.Trips:
      return `트리플 ${r[0]}, 킥커 ${r.slice(1).join('-')}`;
    case Category.Straight:
      return `스트레이트 ${r[0]} 하이`;
    case Category.Flush:
      return `플러시 ${r.join('-')}`;
    case Category.FullHouse:
      return `풀하우스 ${r[0]}-${r[1]}`;
    case Category.Quads:
      return `포카드 ${r[0]}, 킥커 ${r[1]}`;
    case Category.StraightFlush:
      return isRoyal(score) ? ROYAL_NAME : `스트레이트 플러시 ${r[0]} 하이`;
  }
}

/** a가 이기면 양수, 지면 음수, 무승부 0 */
export const compareScores = (a: HandScore, b: HandScore): number => a - b;
