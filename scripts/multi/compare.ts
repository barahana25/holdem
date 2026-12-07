import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

interface ArenaRow { players: number; hands: number; bb100: number; blockBB: number[] }
interface ArenaReport {
  seed: string; blocks: number; opponent: string; mode: string; version: string;
  stackBB: number; model: { iterations: number; entries: number } | null; rows: ArenaRow[];
}
// npm run compare:multi -- results/old.json results/new.json [results/comparison.json]
const [oldFile, newFile, output] = process.argv.slice(2);
assert(oldFile && newFile, '이전 버전과 새 버전의 평가 파일이 필요합니다');
const before = JSON.parse(readFileSync(oldFile, 'utf8')) as ArenaReport;
const after = JSON.parse(readFileSync(newFile, 'utf8')) as ArenaReport;
for (const key of ['seed', 'blocks', 'opponent', 'stackBB'] as const) assert.equal(before[key], after[key], `비교 조건 불일치: ${key}`);
assert.deepEqual(before.rows.map((r) => r.players).sort(), after.rows.map((r) => r.players).sort(), '평가 인원 불일치');
const rows = after.rows.map((row) => {
  const prev = before.rows.find((r) => r.players === row.players);
  assert(prev && prev.hands === row.hands && row.blockBB.length === prev.blockBB.length && row.blockBB.length >= 2);
  const differences = row.blockBB.map((value, i) => value - prev.blockBB[i]!);
  const mean = differences.reduce((a, b) => a + b, 0) / differences.length;
  const variance = differences.reduce((a, b) => a + (b - mean) ** 2, 0) / (differences.length - 1);
  const half = 1.96 * Math.sqrt(variance / differences.length);
  return { players: row.players, handsPerVersion: row.hands, oldBB100: prev.bb100, newBB100: row.bb100,
    improvementBB100: mean * 100, pairedCI95: [(mean - half) * 100, (mean + half) * 100],
    evidence: mean - half > 0 ? 'improved' : mean + half < 0 ? 'regressed' : 'inconclusive' };
});
const report = { before: oldFile, after: newFile, seed: after.seed, opponent: after.opponent, rows };
console.log(JSON.stringify(report, null, 2));
if (output) writeFileSync(output, JSON.stringify(report, null, 2));
