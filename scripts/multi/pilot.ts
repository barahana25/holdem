import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseMultiPolicy } from '../../src/engine/ai/multiPolicy';
import { pairedComparison, promotionGate, type ArenaReport } from './validation';

// One bounded pilot, held-out evaluation, optional four-hour continuation only
// after the predeclared gate passes. All outputs stay local to this repository.
const arg = (name: string, fallback: string) => process.argv.find((s) => s.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const minutes = Number(arg('minutes', '60'));
const extendMinutes = Number(arg('extend-minutes', '240'));
const blocks = Number(arg('blocks', '500'));
const seed = arg('seed', 'multi-10max-pilot-20261202');
const runId = arg('run-id', 'multi10-pilot-20261202');
assert(/^[a-zA-Z0-9_-]+$/.test(runId) && Number.isSafeInteger(blocks) && blocks >= 2);
assert(Number.isFinite(minutes) && minutes > 0 && Number.isFinite(extendMinutes) && extendMinutes >= 0);
const dataDir = arg('data-dir', 'data/multi-10max');
const dir = `${dataDir}/${runId}`;
const checkpoint = `${dataDir}/checkpoint.json.gz`;
const candidatePath = `${dataDir}/candidate.json.gz`;
const published = 'public/ai/multi-10max.json.gz';
const incumbentPath = existsSync(published) ? published : 'public/ai/multi-6max.json.gz';
const summaryPath = `results/${runId}-summary.json`;
assert(!existsSync(summaryPath), '같은 run-id의 실험이 이미 있습니다');
mkdirSync(dir, { recursive: true }); mkdirSync('results', { recursive: true });
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const originalHash = hash(incumbentPath);
const incumbent = `${dir}/incumbent.json.gz`;
copyFileSync(incumbentPath, incumbent);
const phases: unknown[] = [];
function status(state: string, detail: Record<string, unknown> = {}) {
  const value = { state, runId, pid: process.pid, updatedAt: new Date().toISOString(), minutes, extendMinutes, blocks, seed,
    incumbentPath, incumbentSHA256: originalHash, phases, ...detail };
  writeFileSync(`${summaryPath}.tmp`, JSON.stringify(value, null, 2)); renameSync(`${summaryPath}.tmp`, summaryPath);
  console.log(JSON.stringify({ state, ...detail }));
}
async function run(script: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=6144', '--import', 'tsx', script, ...args], { stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${script}: exit ${code}, signal ${signal}`)));
  });
}
async function watchTraining() {
  const until = Date.now() + (minutes + 10) * 60_000;
  while (Date.now() < until) {
    if (existsSync(`${checkpoint}.stop`)) throw new Error('사용자가 학습 중지를 요청했습니다');
    if (existsSync(`${candidatePath}.status.json`)) {
      const s = JSON.parse(readFileSync(`${candidatePath}.status.json`, 'utf8')) as { state: string; pid: number; seed: string; requestedMinutes: number };
      assert.equal(s.seed, seed, '다른 시드의 학습입니다');
      assert.equal(s.requestedMinutes, minutes, '다른 시간 설정의 학습입니다');
      if (s.state === 'completed') return;
      assert.equal(s.state, 'running', '학습이 정상 완료되지 않았습니다');
      process.kill(s.pid, 0); // Fail closed if the watched training process died.
    }
    await new Promise((done) => setTimeout(done, 10_000));
  }
  throw new Error('학습 감시 시간 초과');
}
async function evaluate(phase: string, oldModel: string) {
  assert(!existsSync(`${checkpoint}.stop`), '사용자가 학습 중지를 요청했습니다');
  const training = JSON.parse(readFileSync(`${candidatePath}.status.json`, 'utf8')) as { state: string };
  assert.equal(training.state, 'completed', '완료한 학습만 평가할 수 있습니다');
  const candidate = `${dir}/${phase}-candidate.json.gz`;
  copyFileSync(candidatePath, candidate);
  const policy = parseMultiPolicy(JSON.parse(gunzipSync(readFileSync(candidate)).toString('utf8')));
  assert.equal(policy.version, 2);
  assert.deepEqual(policy.players, [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const suite: { before: ArenaReport; after: ArenaReport }[] = [];
  const reports: string[] = [];
  for (const opponent of ['hard', 'mixed', 'previous']) {
    const pair: ArenaReport[] = [];
    for (const [label, model] of [['incumbent', oldModel], ['candidate', candidate]]) {
      assert(!existsSync(`${checkpoint}.stop`), '사용자가 중지를 요청했습니다');
      const output = `results/${runId}-${phase}-${label}-${opponent}.json`;
      status('evaluating', { phase, opponent, model, output });
      await run('scripts/multi/arena.ts', [`--blocks=${blocks}`, '--players=all', `--opponents=${opponent}`,
        `--seed=${runId}-holdout-${phase}-${opponent}`, '--policy=learned', `--model=${model}`, `--output=${output}`]);
      pair.push(JSON.parse(readFileSync(output, 'utf8')) as ArenaReport); reports.push(output);
    }
    suite.push({ before: pair[0]!, after: pair[1]! });
  }
  const gate = promotionGate(suite);
  const candidateSHA256 = hash(candidate);
  assert(suite.every((s) => s.after.model!.sha256 === candidateSHA256));
  const report = { phase, candidate, candidateSHA256, iterations: policy.iterations, entries: policy.entries.size, gate, reports,
    comparisons: suite.map((s) => ({ opponent: s.after.opponent, rows: pairedComparison(s.before, s.after).map(({ differences: _, ...r }) => r) })) };
  writeFileSync(`results/${runId}-${phase}-decision.json`, JSON.stringify(report, null, 2));
  phases.push(report);
  return report;
}
function promote(candidate: string, expectedIncumbent: string) {
  assert(!existsSync(`${checkpoint}.stop`), '사용자가 중지를 요청했습니다');
  const current = existsSync(published) ? published : incumbentPath;
  assert.equal(hash(current), hash(expectedIncumbent), '평가 중 배포 모델이 변경되어 자동 교체하지 않습니다');
  copyFileSync(candidate, `${published}.tmp`); renameSync(`${published}.tmp`, published);
}
try {
  status('training');
  if (process.argv.includes('--watch')) await watchTraining();
  else await run('scripts/multi/train.ts', [String(minutes), seed, `--checkpoint=${checkpoint}`, `--output=${candidatePath}`, ...(process.argv.includes('--resume') ? ['--resume'] : [])]);
  const pilot = await evaluate('pilot', incumbent);
  if (process.argv.includes('--dry-run')) status('completed', { promoted: false, dryRun: true });
  else if (!pilot.gate.passed) status('completed', { promoted: false, reason: '개선 근거가 부족하거나 일부 조건에서 퇴보 가능성이 있어 기존 모델 유지' });
  else {
    promote(pilot.candidate, incumbent);
    status('promoted', { promoted: true, candidate: pilot.candidate });
    if (extendMinutes > 0) {
      status('extended-training', { promoted: true, candidate: pilot.candidate });
      await run('scripts/multi/train.ts', [String(extendMinutes), seed, `--checkpoint=${checkpoint}`, `--output=${candidatePath}`, '--resume']);
      const extended = await evaluate('extended', pilot.candidate);
      if (extended.gate.passed) promote(extended.candidate, pilot.candidate);
      status('completed', { promoted: true, extendedPromoted: extended.gate.passed,
        deployedSHA256: hash(published), restartServerToLoad: true });
    } else status('completed', { promoted: true, deployedSHA256: hash(published), restartServerToLoad: true });
  }
} catch (error) {
  status('failed', { error: String(error), deployedModelExists: existsSync(published) });
  process.exitCode = 1;
}
