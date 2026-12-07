import { applyMultiAction, type MMatchState, type MView, toMultiView } from '../multi';
import { createRng, type Rng } from '../rng';
import { sampleIndex, softmax } from './math';
import { multiChoices, type MultiChoice } from './multiPolicy';
import { createMultiSampler, type MultiWorld } from './multiSampling';
import { evaluateMultiChoices, type StrengthCache } from './multiSearch';

/** Reconstruct only public betting state, adding sampled private cards and a fresh deck. */
export function rolloutMatch(v: MView, world: MultiWorld): MMatchState {
  const seated = v.inHand.map((_, s) => s).filter((s) => v.inHand[s]);
  const next = (s: number) => {
    for (let i = 1; i <= v.n; i++) if (v.inHand[(s + i) % v.n]) return (s + i) % v.n;
    throw new Error('참가자 없음');
  };
  const sbSeat = seated.length === 2 ? v.button : next(v.button);
  const stacksStart = v.stacks.map((s, i) => s + v.contributed[i]!);
  return {
    config: { startingStack: Math.max(...stacksStart), blindLevels: [[v.sb, v.bb]], handsPerLevel: null },
    seed: 'hypothetical', n: v.n, handNo: v.handNo, button: v.button,
    stacks: v.stacks.slice(), out: v.inHand.map((x) => !x), left: v.inHand.map(() => false), winner: null,
    hand: {
      handNo: v.handNo, seed: 'hypothetical', level: 0, sb: v.sb, bb: v.bb, n: v.n,
      button: v.button, sbSeat, bbSeat: next(sbSeat), street: v.street,
      deck: world.deck.slice(), deckPos: 0, burned: [], board: v.board.slice(),
      inHand: v.inHand.slice(), hole: world.holes.map((x) => x.slice()),
      stacksStart, stacks: v.stacks.slice(), bets: v.bets.slice(), contributed: v.contributed.slice(),
      folded: v.folded.slice(), acted: v.acted.slice(), pot: v.pot, toAct: v.toAct,
      lastRaiseSize: v.lastRaiseSize, log: v.log.map((x) => ({ ...x })), result: null,
    },
  };
}

/** Continuation decisions see only their own sampled cards and the revealed board.
 * Never choose future actions using another seat's sampled private hand.
 */
export function rolloutAction(v: MView, rng: Rng, cache?: StrengthCache) {
  const choices = multiChoices(v);
  if (choices.length === 1) return choices[0]!.action;
  const values = evaluateMultiChoices(v, rng, 32, choices, cache);
  const pot = v.pot + v.bets.reduce((a, b) => a + b, 0);
  const scale = Math.max(v.bb * 0.15, pot * 0.025);
  const probabilities = softmax(values.map((ev) => ev / scale), 1);
  return choices[sampleIndex(probabilities, rng)]!.action;
}

export function evaluateMultiRollouts(v: MView, rng: Rng, choices: MultiChoice[], samples = 64): number[] {
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('탐색 표본 수 오류');
  const sample = createMultiSampler(v);
  const totals = choices.map(() => 0);
  for (let t = 0; t < samples; t++) {
    const world = sample(rng);
    const root = rolloutMatch(v, world);
    const continuationSeed = rng.int(0x7fffffff);
    // Board/own-hand strength is identical in many sibling branches. This cache
    // contains no private opponent cards or sampled future decisions.
    const cache: StrengthCache = new Map();
    for (let a = 0; a < choices.length; a++) {
      if (choices[a]!.action.type === 'fold') continue;
      let m = applyMultiAction(root, v.seat, choices[a]!.action).state;
      const continuation = createRng(`rollout/${continuationSeed}`);
      let actions = 0;
      while (!m.hand!.result && !m.hand!.folded[v.seat]) {
        if (++actions > 200) throw new Error('탐색 핸드가 종료되지 않았습니다');
        const actor = m.hand!.toAct!;
        m = applyMultiAction(m, actor, rolloutAction(toMultiView(m, actor), continuation, cache)).state;
      }
      totals[a]! += m.hand!.result
        ? m.hand!.result!.deltas[v.seat]! + v.contributed[v.seat]!
        : v.contributed[v.seat]! - m.hand!.contributed[v.seat]!;
    }
  }
  return totals.map((x) => x / samples);
}
