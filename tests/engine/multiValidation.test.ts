import { expect, it } from 'vitest';
import { pairedComparison, promotionGate, type ArenaReport } from '../../scripts/multi/validation';

function report(opponent: string, gain: number, hash = 'candidate'): ArenaReport {
  return { seed: 'holdout', blocks: 4, opponent, mode: 'learned', version: 'v2', stackBB: 100,
    model: { sha256: hash, iterations: 100, entries: 5 }, rows: Array.from({ length: 9 }, (_, i) => ({
      players: i + 2, hands: 4 * (i + 2), bb100: 100 + gain,
      blockBB: [0.8, 0.9, 1.1, 1.2].map((v) => v + gain / 100),
    })) };
}
const suite = (gain: number) => ['hard', 'mixed', 'previous'].map((opponent) => ({ before: report(opponent, 0, 'old'), after: report(opponent, gain) }));

it('compares different models using paired deals, rejects incomparable or incomplete results', () => {
  expect(pairedComparison(report('hard', 0, 'old'), report('hard', 5))[0]!.improvementBB100).toBeCloseTo(5);
  expect(() => pairedComparison(report('hard', 0), { ...report('hard', 5), seed: 'other' })).toThrow();
  const truncated = report('hard', 5); truncated.rows[0]!.blockBB.pop();
  expect(() => pairedComparison(report('hard', 0), truncated)).toThrow();
});

it('never promotes noise, zero improvement, material subgroup regression or mixed candidate hashes', () => {
  expect(promotionGate(suite(5)).passed).toBe(true);
  expect(promotionGate(suite(0)).passed).toBe(false);
  expect(promotionGate(suite(-1)).passed).toBe(false);
  const regression = suite(30);
  regression[0]!.after.rows[8]!.blockBB = [-1, -1, -1, -1];
  expect(promotionGate(regression).passed).toBe(false);
  const hashes = suite(5); hashes[0]!.after.model!.sha256 = 'different';
  expect(() => promotionGate(hashes)).toThrow();
});

it('binds evaluation to inference settings as well as a model, and supports model-free search candidates honestly', () => {
  const search = suite(5);
  for (const cell of search) { cell.after.model = null; cell.after.candidateIdentity = 'same-search-settings'; }
  expect(promotionGate(search).passed).toBe(true);
  search[0]!.after.candidateIdentity = 'different-settings';
  expect(() => promotionGate(search)).toThrow();
  const blend = suite(5);
  for (const cell of blend) cell.after.candidateIdentity = 'blend-25';
  blend[0]!.after.candidateIdentity = 'blend-50';
  expect(() => promotionGate(blend)).toThrow();
});
