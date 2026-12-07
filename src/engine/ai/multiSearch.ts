import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import { computePots, type MView } from '../multi';
import type { Rng } from '../rng';
import { multiChoices } from './multiPolicy';
import { estimateRangeTop, handPercentile } from './range';
import { multiPotential, potentialEquity } from './multiPotential';
import { estimateMultiRangeTop } from './multiRange';

/** Expected chips from this decision onward, with exact pot eligibility in each sampled world. */
export function multiShowdownValue(contributed: number[], folded: boolean[], inHand: boolean[], scores: number[], hero: number, added: number): number {
  let won = 0;
  for (const pot of computePots(contributed, folded, inHand)) {
    if (!pot.eligible.includes(hero)) continue;
    const best = Math.max(...pot.eligible.map((s) => scores[s]!));
    if (scores[hero] === best) won += pot.amount / pot.eligible.filter((s) => scores[s] === best).length;
  }
  return won - added;
}
/** Current-board hand percentile. Uses only visible cards, never the server's deck. */
function strengthTable(v: MView, rest: number[]) {
  const result = new Float64Array(52 * 52);
  const lower = new Float64Array(52 * 52);
  const equal = new Float64Array(52 * 52);
  const rows: { a: number; b: number; score: number }[] = [];
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const a = rest[i]!, b = rest[j]!;
    if (!v.board.length) result[a * 52 + b] = result[b * 52 + a] = handPercentile(a, b);
    else rows.push({ a, b, score: evaluateFast([a, b, ...v.board]) });
  }
  rows.sort((a, b) => a.score - b.score);
  for (let i = 0; i < rows.length;) {
    let j = i + 1;
    while (j < rows.length && rows[j]!.score === rows[i]!.score) j++;
    // Mid-rank is essential when the board itself makes everyone's hand equal.
    const p = (i + j) / (2 * rows.length);
    for (let k = i; k < j; k++) {
      const { a, b } = rows[k]!;
      result[a * 52 + b] = result[b * 52 + a] = p;
      lower[a * 52 + b] = lower[b * 52 + a] = i / rows.length;
      equal[a * 52 + b] = equal[b * 52 + a] = (j - i) / rows.length;
    }
    i = j;
  }
  return { percentile: result, lower, equal };
}

/**
 * Bounded Monte Carlo response model: sample distinct opponent hands, their calls/folds,
 * and the remaining board. Multiple callers, all-ins and each side pot are evaluated.
 * This is a one-round approximation: future betting and re-raises are not solved.
 */
export type StrengthCache = Map<string, ReturnType<typeof strengthTable>>;

export function evaluateMultiChoices(v: MView, rng: Rng, samples = 512, choices = multiChoices(v), cache?: StrengthCache, usePotential = false, contextRanges = false): number[] {
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('표본 수는 양의 정수여야 합니다');
  const hero = v.seat;
  const opps = v.inHand.map((_, s) => s).filter((s) => s !== hero && v.inHand[s] && !v.folded[s]);
  const rest = remainingCards([...v.hole, ...v.board]);
  const cacheKey = `${v.hole.slice().sort((a, b) => a - b).join(',')}/${v.board.join(',')}`;
  const strength = cache?.get(cacheKey) ?? strengthTable(v, rest);
  cache?.set(cacheKey, strength);
  const potential = usePotential && v.board.length < 5 ? multiPotential(v) : null;
  const tops = opps.map((s) => contextRanges ? estimateMultiRangeTop(v, s) : estimateRangeTop(v.log, s));
  const postAgg = opps.map((s) => v.log.filter((a) => a.seat === s && a.street !== 'preflop' && (a.kind === 'bet' || a.kind === 'raise')).length);
  const totals = choices.map(() => 0);
  const pot = v.pot + v.bets.reduce((a, b) => a + b, 0);
  const maxBet = Math.max(...v.bets);
  for (let t = 0; t < samples; t++) {
    const available = rest.slice();
    const holes: number[][] = Array.from({ length: v.n }, () => []);
    holes[hero] = v.hole;
    const ranks = Array(v.n).fill(0) as number[];
    const response = Array(v.n).fill(0) as number[];
    // Randomize opponent sampling order to avoid consistently favoring one seat.
    const order = opps.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = rng.int(i + 1); [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (const o of order) {
      const s = opps[o]!;
      let ai = 0, bi = 1;
      for (let attempt = 0; attempt < 128; attempt++) {
        ai = rng.int(available.length);
        bi = rng.int(available.length - 1);
        if (bi >= ai) bi++;
        const a = available[ai]!, b = available[bi]!;
        const prior = handPercentile(a, b) >= 1 - tops[o]! ? 1 : 0.12;
        const likelihood = postAgg[o]! ? 0.1 + 0.9 * strength.percentile[a * 52 + b]! ** Math.min(3, postAgg[o]! + 1) : 1;
        if (rng.next() < prior * likelihood) break;
      }
      const a = available[ai]!, b = available[bi]!;
      holes[s] = [a, b];
      ranks[s] = strength.percentile[a * 52 + b]!;
      response[s] = rng.next();
      available.splice(Math.max(ai, bi), 1); available.splice(Math.min(ai, bi), 1);
    }
    const board = v.board.slice();
    while (board.length < 5) board.push(available.splice(rng.int(available.length), 1)[0]!);
    const scores = holes.map((h) => h.length === 2 ? evaluateFast([...h, ...board]) : 0);
    for (let i = 0; i < choices.length; i++) {
      const action = choices[i]!.action;
      if (action.type === 'fold') continue;
      const to = action.type === 'allin' ? v.bets[hero]! + v.stacks[hero]!
        : action.type === 'raise' ? action.to : v.bets[hero]! + v.legal!.callAmount;
      const added = to - v.bets[hero]!;
      const target = Math.max(maxBet, to);
      const contributed = v.contributed.slice();
      contributed[hero]! += added;
      const folded = v.folded.slice();
      const bets = v.bets.slice();
      bets[hero] = to;
      let projectedPot = pot + added;
      // Responses follow table order after the hero, including previously acting players facing a raise.
      for (let offset = 1; offset < v.n; offset++) {
        const s = (hero + offset) % v.n;
        if (!v.inHand[s] || folded[s] || v.stacks[s] === 0) continue;
        const call = Math.min(v.stacks[s]!, Math.max(0, target - v.bets[s]!));
        if (!call) continue;
        const odds = call / Math.max(1, projectedPot + call);
        // Count committed callers fully; other live players may still fold.
        // Treating every unacted seat as a certain caller badly overestimates fold equity.
        let contenders = 1;
        for (const other of opps) if (other !== s && !folded[other]) {
          contenders += v.stacks[other] === 0 || bets[other]! >= target ? 1 : 0.25;
        }
        const headsEquity = v.board.length ? ranks[s]! : 0.2 + 0.65 * ranks[s]!;
        const index = holes[s]![0]! * 52 + holes[s]![1]!;
        const below = strength.lower[index]!, tie = strength.equal[index]!;
        const approxEquity = potential ? potentialEquity(potential, holes[s]![0]!, holes[s]![1]!, contenders) : v.board.length === 5 && tie > 0
          ? ((below + tie) ** (contenders + 1) - below ** (contenders + 1)) / ((contenders + 1) * tie)
          : headsEquity ** contenders;
        const callProb = 0.03 + 0.94 / (1 + Math.exp((odds + 0.025 - approxEquity) / 0.07));
        if (response[s]! > callProb) folded[s] = true;
        else { contributed[s]! += call; bets[s]! += call; projectedPot += call; }
      }
      totals[i]! += multiShowdownValue(contributed, folded, v.inHand, scores, hero, added);
    }
  }
  return totals.map((x) => x / samples);
}
