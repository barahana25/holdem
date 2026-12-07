import { describe, expect, it } from 'vitest';
import { multiPotential, potentialEquity } from '../../src/engine/ai/multiPotential';
import { PREFLOP_EQUITY } from '../../src/engine/ai/preflopEquity';
import { parseCards } from '../../src/engine/cards';
import { createMultiMatch, startMultiHand, toMultiView } from '../../src/engine/multi';

function view() {
  const m = startMultiHand(createMultiMatch({ startingStack: 1000, blindLevels: [[10, 20]], handsPerLevel: null }, 'potential', 6)).state;
  return toMultiView(m, m.hand!.toAct!);
}

describe('multi-player response equity', () => {
  it('covers all 169 starting hands and real opponent counts', () => {
    expect(Object.keys(PREFLOP_EQUITY)).toHaveLength(169);
    for (const values of Object.values(PREFLOP_EQUITY)) {
      expect(values).toHaveLength(9);
      expect(values.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)).toBe(true);
      for (let i = 1; i < 9; i++) expect(values[i]!).toBeLessThan(values[i - 1]!);
    }
    expect(PREFLOP_EQUITY.AA![0]).toBeGreaterThan(0.83);
    expect(PREFLOP_EQUITY.AA![0]).toBeLessThan(0.87);
    expect(PREFLOP_EQUITY.AA![4]).toBeGreaterThan(0.46);
    expect(PREFLOP_EQUITY.AA![4]).toBeLessThan(0.53);
  });

  it('values a flush draw more highly than the same off-suit high cards', () => {
    const v = view();
    v.hole = parseCards('7c 8d'); v.board = parseCards('As Ks 2d'); v.street = 'flop';
    const table = multiPotential(v, 128);
    const flush = parseCards('Qs Js'), bare = parseCards('Qh Jh');
    expect(potentialEquity(table, flush[0]!, flush[1]!, 1)).toBeGreaterThan(potentialEquity(table, bare[0]!, bare[1]!, 1) + 0.1);
    for (let count = 2; count <= 9; count++) {
      expect(potentialEquity(table, flush[0]!, flush[1]!, count)).toBeLessThanOrEqual(potentialEquity(table, flush[0]!, flush[1]!, count - 1));
    }
    expect(potentialEquity(table, flush[0]!, flush[1]!, 2.5)).toBeCloseTo(
      (potentialEquity(table, flush[0]!, flush[1]!, 2) + potentialEquity(table, flush[0]!, flush[1]!, 3)) / 2, 12);
  });

  it('preserves exact shared-board pot shares and suit/card-order symmetry', () => {
    const v = view();
    v.hole = parseCards('2c 3d'); v.board = parseCards('As Ks Qs Js Ts'); v.street = 'river';
    const table = multiPotential(v, 8);
    const [a, b] = parseCards('4c 5d') as [number, number];
    for (let count = 1; count <= 9; count++) {
      expect(potentialEquity(table, a, b, count)).toBeCloseTo(1 / (count + 1), 12);
      expect(potentialEquity(table, b, a, count)).toBe(potentialEquity(table, a, b, count));
    }
    expect(() => multiPotential(v, 0)).toThrow();
  });
});
