import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import type { MView } from '../multi';
import type { Rng } from '../rng';
import { handPercentile } from './range';
import { estimateMultiRangeTop } from './multiRange';

export interface MultiWorld { holes: number[][]; deck: number[] }

/** Samples hypothetical worlds from public information, never from the real server state. */
export function createMultiSampler(v: MView): (rng: Rng) => MultiWorld {
  const rest = remainingCards([...v.hole, ...v.board]);
  const opponents = v.inHand.map((_, s) => s).filter((s) => s !== v.seat && v.inHand[s] && !v.folded[s]);
  const combos: { a: number; b: number; pre: number; strength: number; score: number }[] = [];
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const a = rest[i]!, b = rest[j]!;
    combos.push({ a, b, pre: handPercentile(a, b), strength: 0.5, score: v.board.length ? evaluateFast([a, b, ...v.board]) : 0 });
  }
  if (v.board.length) {
    combos.sort((a, b) => a.score - b.score);
    for (let i = 0; i < combos.length;) {
      let j = i + 1;
      while (j < combos.length && combos[j]!.score === combos[i]!.score) j++;
      for (let k = i; k < j; k++) combos[k]!.strength = (i + j) / (2 * combos.length);
      i = j;
    }
  }
  const weights = opponents.map((s) => {
    const top = estimateMultiRangeTop(v, s);
    const aggression = v.log.filter((a) => a.seat === s && a.street !== 'preflop' && (a.kind === 'bet' || a.kind === 'raise')).length;
    let total = 0;
    const raw = combos.map((c) => (c.pre >= 1 - top ? 1 : 0.12) * (aggression ? 0.1 + 0.9 * c.strength ** Math.min(3, aggression + 1) : 1));
    const cdf = raw.map((w) => total += w);
    return { raw, cdf, total };
  });
  return (rng) => {
    const holes: number[][] = Array.from({ length: v.n }, () => []);
    holes[v.seat] = v.hole.slice();
    const used = new Set([...v.hole, ...v.board]);
    const order = opponents.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = rng.int(i + 1); [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (const o of order) {
      const w = weights[o]!;
      let selected = -1;
      for (let attempt = 0; attempt < 64; attempt++) {
        const r = rng.next() * w.total;
        let lo = 0, hi = combos.length - 1;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (w.cdf[mid]! < r) lo = mid + 1; else hi = mid; }
        const c = combos[lo]!;
        if (!used.has(c.a) && !used.has(c.b)) { selected = lo; break; }
      }
      if (selected < 0) {
        // Exact conditional fallback, rather than accepting a colliding/out-of-range pair.
        const possible = combos.map((c, i) => !used.has(c.a) && !used.has(c.b) ? w.raw[i]! : 0);
        let r = rng.next() * possible.reduce((a, b) => a + b, 0);
        for (let i = 0; i < possible.length; i++) if (possible[i]! > 0 && (r -= possible[i]!) <= 0) { selected = i; break; }
        if (selected < 0) for (let i = possible.length - 1; i >= 0; i--) if (possible[i]! > 0) { selected = i; break; }
      }
      const c = combos[selected]!;
      holes[opponents[o]!] = [c.a, c.b];
      used.add(c.a); used.add(c.b);
    }
    const deck = rest.filter((c) => !used.has(c));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = rng.int(i + 1); [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    return { holes, deck };
  };
}
