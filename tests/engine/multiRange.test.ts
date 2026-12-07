import { describe, expect, it } from 'vitest';
import { estimateMultiRangeTop } from '../../src/engine/ai/multiRange';
import { estimateRangeTop } from '../../src/engine/ai/range';
import { applyMultiAction, createMultiMatch, startMultiHand, toMultiView } from '../../src/engine/multi';
import { rotateView, toDisplay } from '../../src/online/remap';

const config = { startingStack: 2000, blindLevels: [[10, 20]] as [number, number][], handsPerLevel: null };
describe('contextual preflop ranges', () => {
  it('distinguishes a first raise by a seat from the table’s three-bet and four-bet', () => {
    let m = startMultiHand(createMultiMatch(config, 'context', 6, { firstButton: 0 })).state;
    const opener = m.hand!.toAct!;
    m = applyMultiAction(m, opener, { type: 'raise', to: 60 }).state;
    const reraiser = m.hand!.toAct!;
    m = applyMultiAction(m, reraiser, { type: 'raise', to: 180 }).state;
    let v = toMultiView(m, m.hand!.toAct!);
    expect(estimateRangeTop(v.log, opener)).toBe(estimateRangeTop(v.log, reraiser));
    expect(estimateMultiRangeTop(v, opener)).toBe(estimateRangeTop(v.log, opener));
    expect(estimateMultiRangeTop(v, reraiser)).toBe(0.18);
    const fourBettor = m.hand!.toAct!;
    m = applyMultiAction(m, fourBettor, { type: 'raise', to: 540 }).state;
    v = toMultiView(m, m.hand!.toAct!);
    expect(estimateMultiRangeTop(v, fourBettor)).toBe(0.08);
    const rotated = rotateView(v, v.seat);
    expect(estimateMultiRangeTop(rotated, toDisplay(fourBettor, v.seat, 6))).toBe(0.08);
  });

  it('allows wider heads-up re-raises and preserves ordinary unraised pots', () => {
    let m = startMultiHand(createMultiMatch(config, 'heads', 2, { firstButton: 0 })).state;
    let v = toMultiView(m, 0);
    expect(estimateMultiRangeTop(v, 1)).toBe(1);
    m = applyMultiAction(m, 0, { type: 'raise', to: 60 }).state;
    m = applyMultiAction(m, 1, { type: 'raise', to: 180 }).state;
    v = toMultiView(m, 0);
    expect(estimateMultiRangeTop(v, 1)).toBe(0.4);
  });
});
