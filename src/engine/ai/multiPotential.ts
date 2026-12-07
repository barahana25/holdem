import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import type { MView } from '../multi';
import { createRng } from '../rng';
import { startingHandKey } from '../startingHands';
import { PREFLOP_EQUITY } from './preflopEquity';

/** Equity by opponent count, rather than a power of current made-hand percentile.
 * Completion samples explicitly include draws, board counterfeits and split pots.
 */
export function multiPotential(v: MView, samples = 32): Float64Array {
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('승률 표본 수 오류');
  const result = new Float64Array(52 * 52 * 9);
  const rest = remainingCards([...v.hole, ...v.board]);
  const rng = createRng(`potential-v1/${v.hole.slice().sort((a, b) => a - b).join(',')}/${v.board.join(',')}`);
  const boardMissing = 5 - v.board.length;
  const mine = new Int32Array(7), theirs = new Int32Array(7);
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const a = rest[i]!, b = rest[j]!;
    let equities: readonly number[];
    if (!v.board.length) equities = PREFLOP_EQUITY[startingHandKey(a, b)]!;
    else {
      const totals = Array<number>(9).fill(0);
      const available = rest.filter((c) => c !== a && c !== b);
      mine[0] = a; mine[1] = b;
      v.board.forEach((c, k) => { mine[2 + k] = c; theirs[2 + k] = c; });
      for (let t = 0; t < samples; t++) {
        for (let k = 0; k < boardMissing + 18; k++) {
          const p = k + rng.int(available.length - k);
          [available[k], available[p]] = [available[p]!, available[k]!];
        }
        for (let k = 0; k < boardMissing; k++) mine[2 + v.board.length + k] = theirs[2 + v.board.length + k] = available[k]!;
        const hero = evaluateFast(mine);
        let beaten = false, ties = 1;
        for (let k = 0; k < 9; k++) {
          theirs[0] = available[boardMissing + 2 * k]!; theirs[1] = available[boardMissing + 2 * k + 1]!;
          const villain = evaluateFast(theirs);
          if (villain > hero) beaten = true;
          if (villain === hero) ties++;
          if (!beaten) totals[k]! += 1 / ties;
        }
      }
      equities = totals.map((x) => x / samples);
    }
    for (let k = 0; k < 9; k++) result[(a * 52 + b) * 9 + k] = result[(b * 52 + a) * 9 + k] = equities[k]!;
  }
  return result;
}

/** Fractional counts represent players who have not yet committed to a call. */
export function potentialEquity(table: Float64Array, a: number, b: number, opponents: number): number {
  const count = Math.max(1, Math.min(9, opponents));
  const low = Math.floor(count), high = Math.ceil(count), offset = (a * 52 + b) * 9;
  const weight = count - low;
  return (1 - weight) * table[offset + low - 1]! + weight * table[offset + high - 1]!;
}
