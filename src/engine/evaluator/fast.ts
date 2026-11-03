import type { Card } from '../cards';
import { Category, type HandScore, WHEEL_TOP } from './score';

// 비트마스크 직접 판정기 (D-005의 대안 4)
// 13비트 랭크 마스크(bit r = 랭크 r 존재)로 5~7장을 조합 탐색 없이 한 번에 판정한다.
//
//   suit[s] : 수트 s의 랭크 마스크  → 플러시·스트레이트 플러시
//   m1..m4  : 그 랭크가 1·2·3·4장 이상 있는 마스크 → 페어·트리플·포카드
//
// 7장에서 플러시가 있으면 포카드·풀하우스는 불가능하다(카드가 8장 필요).
// 그래서 플러시를 먼저 확인하고 바로 반환해도 된다.

const SIZE = 1 << 13;

/** 마스크의 1비트 개수 */
const POPCOUNT = new Uint8Array(SIZE);
/** 스트레이트 최고 랭크 + 1 (없으면 0) */
const STRAIGHT_TOP = new Uint8Array(SIZE);
/** 상위 5개 랭크를 4비트씩 담은 값 r1<<16 | … | r5 (5개 미만이면 있는 만큼) */
const TOP5 = new Int32Array(SIZE);

const WHEEL_MASK = (1 << 12) | 0b1111; // A,2,3,4,5

for (let m = 0; m < SIZE; m++) {
  let count = 0;
  let packed = 0;
  let taken = 0;
  for (let r = 12; r >= 0; r--) {
    if (m & (1 << r)) {
      count++;
      if (taken < 5) {
        packed |= r << (16 - 4 * taken);
        taken++;
      }
    }
  }
  POPCOUNT[m] = count;
  TOP5[m] = packed;

  for (let top = 12; top >= 4; top--) {
    const run = 0b11111 << (top - 4);
    if ((m & run) === run) {
      STRAIGHT_TOP[m] = top + 1;
      break;
    }
  }
  if (STRAIGHT_TOP[m] === 0 && (m & WHEEL_MASK) === WHEEL_MASK) STRAIGHT_TOP[m] = WHEEL_TOP + 1;
}

/** 가장 높은 1비트의 위치 */
const highest = (mask: number): number => 31 - Math.clz32(mask);

/** 상위 k개 랭크 (k ≤ 5) 를 낮은 자리부터 채운 값 */
const topK = (mask: number, k: number): number => TOP5[mask]! >> (4 * (5 - k));

/** 5~7장 판정. 할당 없음 */
export function evaluateFast(cards: ArrayLike<Card>, length: number = cards.length): HandScore {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  let m1 = 0, m2 = 0, m3 = 0, m4 = 0;

  for (let i = 0; i < length; i++) {
    const c = cards[i]!;
    const bit = 1 << (c >> 2);
    switch (c & 3) {
      case 0: s0 |= bit; break;
      case 1: s1 |= bit; break;
      case 2: s2 |= bit; break;
      default: s3 |= bit;
    }
    // 같은 랭크가 몇 장째인지에 따라 m1 → m2 → m3 → m4로 올린다
    if (m1 & bit) {
      if (m2 & bit) {
        if (m3 & bit) m4 |= bit;
        else m3 |= bit;
      } else m2 |= bit;
    } else m1 |= bit;
  }

  const flushMask =
    POPCOUNT[s0]! >= 5 ? s0 : POPCOUNT[s1]! >= 5 ? s1 : POPCOUNT[s2]! >= 5 ? s2 : POPCOUNT[s3]! >= 5 ? s3 : 0;
  if (flushMask) {
    const st = STRAIGHT_TOP[flushMask]!;
    if (st) return (Category.StraightFlush << 20) | ((st - 1) << 16);
    return (Category.Flush << 20) | TOP5[flushMask]!;
  }

  if (m4) {
    const q = highest(m4);
    return (Category.Quads << 20) | (q << 16) | (highest(m1 & ~(1 << q)) << 12);
  }

  if (m3) {
    const t = highest(m3);
    const pairs = m2 & ~(1 << t); // 두 번째 트리플도 페어로 쓸 수 있다
    if (pairs) return (Category.FullHouse << 20) | (t << 16) | (highest(pairs) << 12);
  }

  const st = STRAIGHT_TOP[m1]!;
  if (st) return (Category.Straight << 20) | ((st - 1) << 16);

  if (m3) {
    const t = highest(m3);
    return (Category.Trips << 20) | (t << 16) | (topK(m1 & ~(1 << t), 2) << 8);
  }

  if (m2) {
    const p1 = highest(m2);
    const rest = m2 & ~(1 << p1);
    if (rest) {
      const p2 = highest(rest);
      // 세 번째 페어가 있으면 그 랭크도 킥커 후보가 된다 (m1에 포함)
      const kicker = highest(m1 & ~(1 << p1) & ~(1 << p2));
      return (Category.TwoPair << 20) | (p1 << 16) | (p2 << 12) | (kicker << 8);
    }
    return (Category.OnePair << 20) | (p1 << 16) | (topK(m1 & ~(1 << p1), 3) << 4);
  }

  return (Category.HighCard << 20) | TOP5[m1]!;
}
