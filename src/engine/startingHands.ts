import { type Card, RANK_CHARS, rankOf, suitOf } from './cards';

// 169 시작핸드: 페어 13 + 수티드 78 + 오프수트 78
// 13×13 격자 좌표: index 0 = A … 12 = 2
//   대각선(row = col)   페어
//   위 삼각형(row < col) 수티드  예) AKs = (0, 1)
//   아래 삼각형(row > col) 오프수트 예) AKo = (1, 0)

const gridIndex = (rank: number): number => 12 - rank;

export function startingHandKey(a: Card, b: Card): string {
  const ra = rankOf(a);
  const rb = rankOf(b);
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  const head = RANK_CHARS[hi]! + RANK_CHARS[lo]!;
  if (hi === lo) return head;
  return head + (suitOf(a) === suitOf(b) ? 's' : 'o');
}

export function startingHandCell(key: string): { row: number; col: number } {
  const hi = gridIndex(RANK_CHARS.indexOf(key[0]!));
  const lo = gridIndex(RANK_CHARS.indexOf(key[1]!));
  if (key.length === 2) return { row: hi, col: hi };
  return key[2] === 's' ? { row: hi, col: lo } : { row: lo, col: hi };
}

/** 격자 순서(행 우선)의 169개 키 */
export const STARTING_HAND_GRID: string[][] = Array.from({ length: 13 }, (_, row) =>
  Array.from({ length: 13 }, (_, col) => {
    const r1 = RANK_CHARS[12 - row]!;
    const r2 = RANK_CHARS[12 - col]!;
    if (row === col) return r1 + r1;
    return row < col ? r1 + r2 + 's' : r2 + r1 + 'o';
  }),
);

export const ALL_STARTING_HANDS: string[] = STARTING_HAND_GRID.flat();

/** 해당 핸드의 카드 조합 수: 페어 6, 수티드 4, 오프수트 12 (합계 1326) */
export function comboCount(key: string): number {
  if (key.length === 2) return 6;
  return key[2] === 's' ? 4 : 12;
}
