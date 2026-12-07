import { describe, expect, it } from 'vitest';
import { createMultiSampler } from '../../src/engine/ai/multiSampling';
import { evaluateMultiRollouts, rolloutAction, rolloutMatch } from '../../src/engine/ai/multiRollout';
import { createMultiMaster } from '../../src/engine/ai/multiMaster';
import { multiChoices } from '../../src/engine/ai/multiPolicy';
import { applyMultiAction, createMultiMatch, getMultiLegal, multiTotalChips, startMultiHand, toMultiView } from '../../src/engine/multi';
import { createRng } from '../../src/engine/rng';

const config = { startingStack: 1000, blindLevels: [[10, 20]] as [number, number][], handsPerLevel: null };

describe('multi-player lookahead', () => {
  it('samples a complete non-colliding deck from the public view', () => {
    const m = startMultiHand(createMultiMatch(config, 'sampler', 10)).state;
    const view = toMultiView(m, m.hand!.toAct!);
    const sample = createMultiSampler(view), rng = createRng('worlds');
    for (let i = 0; i < 100; i++) {
      const world = sample(rng);
      const cards = [...world.holes.flat(), ...view.board, ...world.deck];
      expect(cards).toHaveLength(52);
      expect(new Set(cards).size).toBe(52);
      expect(world.holes[view.seat]).toEqual(view.hole);
    }
  });

  it('reconstructs public state and preserves the actual engine result when supplied the same hypothetical world', () => {
    let m = startMultiHand(createMultiMatch(config, 'reconstruct', 4, { stacks: [80, 250, 1000, 600] })).state;
    m = applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 60 }).state;
    const h = m.hand!;
    const v = toMultiView(m, h.toAct!);
    let copy = rolloutMatch(v, { holes: h.hole.map((x) => x.slice()), deck: h.deck.slice(h.deckPos) });
    expect(getMultiLegal(copy.hand!)).toEqual(getMultiLegal(h));
    expect(toMultiView(copy, h.toAct!)).toEqual(v);
    while (!m.hand!.result) {
      const s = m.hand!.toAct!;
      const legal = getMultiLegal(m.hand!);
      const action = { type: legal.canCheck ? 'check' as const : 'call' as const };
      m = applyMultiAction(m, s, action).state;
      copy = applyMultiAction(copy, s, action).state;
    }
    expect(copy.hand!.result).toEqual(m.hand!.result);
  });

  it('does not reopen action after a short all-in in its reconstructed state', () => {
    let m = startMultiHand(createMultiMatch(config, 'short', 3, { firstButton: 0, stacks: [1000, 1000, 70] })).state;
    m = applyMultiAction(m, 0, { type: 'raise', to: 60 }).state;
    m = applyMultiAction(m, 1, { type: 'call' }).state;
    m = applyMultiAction(m, 2, { type: 'allin' }).state;
    const v = toMultiView(m, 0);
    expect(v.legal!.canRaise).toBe(false);
    const clone = rolloutMatch(v, createMultiSampler(v)(createRng('sample')));
    expect(getMultiLegal(clone.hand!)).toEqual(v.legal);
  });

  it('continuation policies cannot inspect another sampled player hand or future cards', () => {
    const m = startMultiHand(createMultiMatch(config, 'private', 6)).state;
    const seat = m.hand!.toAct!;
    const first = toMultiView(m, seat);
    const other = structuredClone(m);
    other.hand!.deck.reverse();
    for (let s = 0; s < 6; s++) if (s !== seat) other.hand!.hole[s] = [0, 1];
    expect(rolloutAction(first, createRng('same'))).toEqual(rolloutAction(toMultiView(other, seat), createRng('same')));
    expect(createMultiSampler(first)(createRng('same'))).toEqual(createMultiSampler(toMultiView(other, seat))(createRng('same')));
  });

  it('returns finite estimates and plays full 2–10-player hands with conserved chips', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      let m = startMultiHand(createMultiMatch(config, `lookahead/${n}`, n)).state;
      const bots = Array.from({ length: n }, (_, s) => createMultiMaster(`${n}/${s}`, { version: 'v2', samples: 32, rolloutSamples: 8 }));
      let steps = 0;
      while (!m.hand!.result) {
        expect(++steps).toBeLessThan(200);
        const seat = m.hand!.toAct!, view = toMultiView(m, seat);
        if (steps === 1) {
          const ev = evaluateMultiRollouts(view, createRng('finite'), multiChoices(view), 4);
          expect(ev.every(Number.isFinite)).toBe(true);
          expect(ev[0]).toBe(0); // folding loses no additional chips
        }
        const before = JSON.stringify(m);
        const action = bots[seat]!.decide(view);
        expect(JSON.stringify(m)).toBe(before);
        m = applyMultiAction(m, seat, action).state;
        expect(multiTotalChips(m)).toBe(1000 * n);
      }
    }
  });
});
