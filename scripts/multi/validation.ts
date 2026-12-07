import assert from 'node:assert/strict';

export interface ArenaRow { players: number; hands: number; bb100: number; blockBB: number[] }
export interface ArenaReport {
  seed: string; blocks: number; opponent: string; mode: string; version: string;
  stackBB: number; model: { sha256?: string; iterations: number; entries: number } | null; rows: ArenaRow[];
  /** Hash of inference settings + actual model hash, also defined for calculation-only arms. */
  candidateIdentity?: string;
}

function stats(values: number[], z = 1.96) {
  assert(values.length >= 2 && values.every(Number.isFinite), '유효한 독립 묶음이 필요합니다');
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const varianceOfMean = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1) / values.length;
  const half = z * Math.sqrt(varianceOfMean);
  return { mean, varianceOfMean, ci: [mean - half, mean + half] as [number, number] };
}

export function pairedComparison(before: ArenaReport, after: ArenaReport) {
  for (const key of ['seed', 'blocks', 'opponent', 'stackBB'] as const) assert.equal(before[key], after[key], `비교 조건 불일치: ${key}`);
  assert.deepEqual(before.rows.map((r) => r.players).sort(), after.rows.map((r) => r.players).sort(), '평가 인원 불일치');
  assert(new Set(after.rows.map((r) => r.players)).size === after.rows.length && after.rows.length > 0);
  return after.rows.map((row) => {
    const prev = before.rows.find((r) => r.players === row.players)!;
    assert(row.blockBB.length === after.blocks && prev.blockBB.length === after.blocks &&
      prev.hands === row.hands && row.hands === after.blocks * row.players);
    const differences = row.blockBB.map((value, i) => (value - prev.blockBB[i]!) * 100);
    const s = stats(differences);
    return { players: row.players, handsPerVersion: row.hands, oldBB100: prev.bb100, newBB100: row.bb100,
      improvementBB100: s.mean, pairedCI95: s.ci,
      evidence: s.ci[0] > 0 ? 'improved' : s.ci[1] < 0 ? 'regressed' : 'inconclusive', differences };
  });
}

/** Predeclared empirical gate, not a poker-strength or equilibrium certificate.
 * Equal weight to table sizes and opponent families. Wider per-cell intervals
 * guard against substantial regressions when inspecting many cells. */
export function promotionGate(suite: { before: ArenaReport; after: ArenaReport }[]) {
  assert(suite.length >= 3 && new Set(suite.map((s) => s.after.opponent)).size === suite.length);
  const identity = (r: ArenaReport) => r.candidateIdentity ?? r.model?.sha256;
  assert(suite.every((s) => identity(s.after) && identity(s.after) === identity(suite[0]!.after)));
  const groups = suite.map(({ before, after }) => {
    const rows = pairedComparison(before, after);
    assert.deepEqual(rows.map((r) => r.players).sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const cells = rows.map((r) => ({ players: r.players, ...stats(r.differences, 3.3) }));
    const means = (selected: typeof rows) => Array.from({ length: after.blocks }, (_, b) =>
      selected.reduce((sum, r) => sum + r.differences[b]!, 0) / selected.length);
    return { opponent: after.opponent, all: stats(means(rows)), target: stats(means(rows.filter((r) => r.players >= 6))), cells };
  });
  const combine = (key: 'all' | 'target') => {
    const mean = groups.reduce((sum, g) => sum + g[key].mean, 0) / groups.length;
    const half = 1.96 * Math.sqrt(groups.reduce((sum, g) => sum + g[key].varianceOfMean, 0)) / groups.length;
    return { improvementBB100: mean, ci95: [mean - half, mean + half] as [number, number] };
  };
  const all = combine('all'), target = combine('target');
  const noMaterialRegression = groups.every((g) => g.cells.every((c) => c.ci[0] >= -20));
  const passed = all.ci95[0] > 0 && target.ci95[0] > 0 && groups.every((g) => g.target.mean >= 0) && noMaterialRegression;
  return { passed, all, target, noMaterialRegression, regressionMarginBB100: 20, perCellZ: 3.3, groups };
}
