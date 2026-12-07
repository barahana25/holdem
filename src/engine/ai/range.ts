import { type Card, rankOf, suitOf } from '../cards';
import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import type { LoggedAction, Seat } from '../game';
import type { Rng } from '../rng';
import { clamp } from './math';

// 상대 레인지 추정 (어려움 난이도)

/**
 * Chen 공식: 프리플랍 2장의 강도 점수 (Bill Chen, 손으로 계산 가능한 근사)
 *  - 높은 카드: A 10, K 8, Q 7, J 6, 그 아래는 숫자/2
 *  - 페어는 2배 (최소 5), 수티드 +2
 *  - 간격 감점: 0, -1, -2, -4, 4칸 이상 -5
 *  - 간격 0~1이고 둘 다 Q 미만이면 +1 (스트레이트 가능성)
 *  - 소수점은 올림
 */
export function chenScore(a: Card, b: Card): number {
  const hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  const base = (r: number) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
  if (hi === lo) return Math.ceil(Math.max(base(hi) * 2, 5));
  let s = base(hi);
  if (suitOf(a) === suitOf(b)) s += 2;
  const gap = hi - lo - 1;
  s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && hi < 10) s += 1;
  return Math.ceil(s);
}

/** 1326개 조합의 Chen 점수 백분위 (1 = 최상위). [a*52+b] 인덱스 */
const PERCENTILE = new Float32Array(52 * 52);
{
  const combos: { a: number; b: number; s: number }[] = [];
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) combos.push({ a, b, s: chenScore(a, b) });
  combos.sort((x, y) => x.s - y.s);
  // 같은 점수는 같은 백분위 (그 점수 이하 조합 비율)
  let i = 0;
  while (i < combos.length) {
    let j = i;
    while (j < combos.length && combos[j]!.s === combos[i]!.s) j++;
    const p = j / combos.length;
    for (let k = i; k < j; k++) {
      const { a, b } = combos[k]!;
      PERCENTILE[a * 52 + b] = p;
      PERCENTILE[b * 52 + a] = p;
    }
    i = j;
  }
}

export const handPercentile = (a: Card, b: Card): number => PERCENTILE[a * 52 + b]!;

/**
 * 상대의 이번 핸드 행동으로 "상대 레인지 상위 몇 %"를 추정한다.
 * 프리플랍 레이즈·리레이즈가 가장 큰 신호이고, 플랍 이후 공격도 조금씩 좁힌다.
 * aggression: 상대가 평소 공격적이면(학습값) 덜 좁힌다.
 */
/** 레인지 추정이 읽는 행동 기록 (1대1·다인원 공통, 좌석은 숫자) */
export type RangeLog = readonly (Omit<LoggedAction, 'seat'> & { seat: number })[];

export function estimateRangeTop(log: RangeLog, oppSeat: number, aggression = 0.3): number {
  let top = 1;
  let preflopRaises = 0;
  for (const a of log) {
    if (a.seat !== oppSeat) continue;
    // 팟보다 2배 넘게 키우거나 올인하면 훨씬 강한 레인지로 본다
    const potBefore = a.potAfter - a.amount;
    if ((a.kind === 'raise' || a.kind === 'bet') && (a.allIn || a.amount > potBefore * 2)) top *= 0.5;
    if (a.street === 'preflop') {
      if (a.kind === 'raise') preflopRaises++;
      else if (a.kind === 'call' && top === 1) top = 0.85;
    } else if (a.kind === 'bet' || a.kind === 'raise') {
      top *= 0.82;
    } else if (a.kind === 'call') {
      top *= 0.92;
    }
  }
  if (preflopRaises === 1) top *= 0.55;
  else if (preflopRaises >= 2) top *= 0.25;
  // 공격적인 상대일수록 레인지가 넓다 (블러핑이 섞여 있다)
  const looseness = clamp((aggression - 0.3) * 1.2, 0, 0.5);
  return clamp(top + (1 - top) * looseness, 0.08, 1);
}

/**
 * 레인지 가중 몬테카를로: 상대 핸드를 뽑고 레인지 밖이면 낮은 확률로만 받아들인다(기각 표집).
 * 레인지 밖도 0이 아닌 이유: 블러핑·실수 가능성을 남긴다.
 */
export function equityVsRange(hero: Card[], board: Card[], rangeTop: number, samples: number, rng: Rng): number {
  const rest = remainingCards([...hero, ...board]);
  const len = rest.length;
  const hb = new Int32Array(7);
  const vb = new Int32Array(7);
  hb[0] = hero[0]!;
  hb[1] = hero[1]!;
  board.forEach((c, i) => {
    hb[2 + i] = c;
    vb[2 + i] = c;
  });
  const need = 2 + (5 - board.length);
  const threshold = 1 - rangeTop;
  let score = 0;
  let n = 0;
  let tries = 0;
  while (n < samples && tries < samples * 20) {
    tries++;
    for (let i = 0; i < need; i++) {
      const j = i + rng.int(len - i);
      const t = rest[i]!;
      rest[i] = rest[j]!;
      rest[j] = t;
    }
    const v0 = rest[0]!;
    const v1 = rest[1]!;
    if (handPercentile(v0, v1) < threshold && rng.next() > 0.12) continue;
    vb[0] = v0;
    vb[1] = v1;
    for (let i = board.length, k = 2; i < 5; i++, k++) {
      hb[2 + i] = rest[k]!;
      vb[2 + i] = rest[k]!;
    }
    const h = evaluateFast(hb, 7);
    const v = evaluateFast(vb, 7);
    score += h > v ? 1 : h === v ? 0.5 : 0;
    n++;
  }
  return n ? score / n : 0.5;
}

/**
 * 다인원: 상대마다 레인지가 다를 때의 승률 (D-037). 상대별로 기각 표집하고, 가장 강한 상대와 비교한다.
 * 공동 승자는 실제 인원수대로 팟을 나눈다.
 */
export function equityVsRanges(hero: Card[], board: Card[], tops: readonly number[], samples: number, rng: Rng): number {
  if (tops.length === 1) return equityVsRange(hero, board, tops[0]!, samples, rng);
  const rest = remainingCards([...hero, ...board]);
  const len = rest.length;
  const k = tops.length;
  const hb = new Int32Array(7);
  const vbs = Array.from({ length: k }, () => new Int32Array(7));
  hb[0] = hero[0]!;
  hb[1] = hero[1]!;
  board.forEach((c, i) => {
    hb[2 + i] = c;
    for (const vb of vbs) vb[2 + i] = c;
  });
  const need = 2 * k + (5 - board.length);
  let score = 0;
  let n = 0;
  let tries = 0;
  outer: while (n < samples && tries < samples * 30) {
    tries++;
    for (let i = 0; i < need; i++) {
      const j = i + rng.int(len - i);
      const t = rest[i]!;
      rest[i] = rest[j]!;
      rest[j] = t;
    }
    for (let o = 0; o < k; o++) {
      const v0 = rest[2 * o]!;
      const v1 = rest[2 * o + 1]!;
      if (handPercentile(v0, v1) < 1 - tops[o]! && rng.next() > 0.12) continue outer;
      vbs[o]![0] = v0;
      vbs[o]![1] = v1;
    }
    for (let i = board.length, p = 2 * k; i < 5; i++, p++) {
      hb[2 + i] = rest[p]!;
      for (const vb of vbs) vb[2 + i] = rest[p]!;
    }
    const h = evaluateFast(hb, 7);
    let beaten = false;
    let ties = 1;
    for (const vb of vbs) {
      const v = evaluateFast(vb, 7);
      if (v > h) beaten = true;
      if (v === h) ties++;
    }
    score += beaten ? 0 : 1 / ties;
    n++;
  }
  return n ? score / n : 1 / (k + 1);
}
