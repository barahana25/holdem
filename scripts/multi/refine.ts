import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pairedComparison, promotionGate, type ArenaReport } from './validation';

// A fresh experiment, not retuning on the first experiment's holdout seed.
const id = process.argv[2] ?? 'multi-guarded-20261203';
assert(/^[A-Za-z0-9_-]+$/.test(id));
const out = `results/${id}`;
assert(!existsSync(out)); mkdirSync(out, { recursive: true });
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const incumbent = 'data/multi-research/multi-research-20261203/incumbent.json.gz';
const prior = 'data/multi-research/multi-research-20261203/prior.json.gz';
const expanded = 'data/multi-research/multi-research-20261203/expanded.json.gz';
const published = 'public/ai/multi-6max.json.gz';
const publicHash = hash(published);
type Arm = { name: string; model: string; actions: string; mix: string; blend: number };
const arms: Arm[] = [{ name: 'incumbent', model: incumbent, actions: 'legacy', mix: 'legacy', blend: 0.25 }];
for (const [name, model, actions] of [['prior', prior, 'legacy'], ['expanded', expanded, 'expanded']]) {
  for (const blend of [0.1, 0.25]) arms.push({ name: `${name}-${blend === 0.1 ? '10' : '25'}`, model: model!, actions: actions!, mix: 'blend', blend });
}
const state: Record<string, unknown> = { id, state: 'starting', pid: process.pid, published, publicHash, promoted: false, development: [] };
const status = (label: string, detail: Record<string, unknown> = {}) => {
  Object.assign(state, { state: label, updatedAt: new Date().toISOString() }, detail);
  writeFileSync(`${out}/summary.json.tmp`, JSON.stringify(state, null, 2)); renameSync(`${out}/summary.json.tmp`, `${out}/summary.json`);
  console.log(JSON.stringify({ state: label, ...detail }));
};
writeFileSync(`${out}/plan.json`, JSON.stringify({ arms, hashes: Object.fromEntries(arms.map((a) => [a.model, hash(a.model)])),
  development: { players: [6, 10], blocks: 32, opponents: ['hard', 'mixed'], seed: `${id}/dev/<opponent>` },
  selection: 'Highest equal-cell mean improvement, nonnegative in BOTH opponent families; no training or early stopping',
  holdout: { players: [2,3,4,5,6,7,8,9,10], blocks: 100, opponents: ['hard', 'mixed', 'previous'], seed: `${id}/holdout/<opponent>` },
  evGuard: 'on for every arm', gate: 'Unchanged promotionGate', publication: 'never automatic' }, null, 2));
async function arena(phase: string, opponent: string, arm: Arm) {
  assert(!existsSync(`${out}/stop`), 'Stop requested');
  const job = `${phase}-${opponent}-${arm.name}`, output = `${out}/${job}.json`;
  status('running', { job });
  await new Promise<void>((done, fail) => {
    const log = createWriteStream(`${out}/${job}.log`);
    const child = spawn(process.execPath, ['--max-old-space-size=4096', '--import', 'tsx', 'scripts/multi/arena.ts',
      `--blocks=${phase === 'dev' ? 32 : 100}`, `--players=${phase === 'dev' ? '6,10' : 'all'}`, `--opponents=${opponent}`,
      `--seed=${id}/${phase}/${opponent}`, '--policy=learned', `--model=${arm.model}`, `--actions=${arm.actions}`, `--mix=${arm.mix}`,
      `--blend=${arm.blend}`, '--ev-guard=on', `--output=${output}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
    const timer = setTimeout(() => { child.kill(); fail(new Error('Evaluation timeout')); }, 30 * 60_000);
    child.once('error', (error) => { clearTimeout(timer); log.end(); fail(error); });
    child.once('exit', (code) => { clearTimeout(timer); log.end(); code === 0 ? done() : fail(new Error(`${job} exited ${code}`)); });
  });
  return JSON.parse(readFileSync(output, 'utf8')) as ArenaReport;
}
try {
  const development = new Map<string, number[]>();
  for (const opponent of ['hard', 'mixed']) {
    const before = await arena('dev', opponent, arms[0]!);
    for (const arm of arms.slice(1)) {
      const after = await arena('dev', opponent, arm);
      const rows = pairedComparison(before, after).map(({ differences: _, ...row }) => row);
      const means = development.get(arm.name) ?? [];
      means.push(rows.reduce((sum, row) => sum + row.improvementBB100, 0) / rows.length); development.set(arm.name, means);
      (state.development as unknown[]).push({ name: arm.name, opponent, rows });
      status('screening');
    }
  }
  const ranked = [...development].filter(([, means]) => means.length === 2 && means.every((m) => m >= 0))
    .map(([name, means]) => ({ name, mean: (means[0]! + means[1]!) / 2 })).filter((r) => r.mean > 0).sort((a,b) => b.mean - a.mean);
  const selected = ranked[0] && arms.find((a) => a.name === ranked[0]!.name);
  if (!selected) status('completed', { reason: 'No guarded candidate improved in both development families', publicHashAfter: hash(published) });
  else {
    status('selected', { selected, devMeanBB100: ranked[0]!.mean });
    const suite: { before: ArenaReport; after: ArenaReport }[] = [];
    for (const opponent of ['hard', 'mixed', 'previous']) suite.push({ before: await arena('holdout', opponent, arms[0]!), after: await arena('holdout', opponent, selected) });
    const gate = promotionGate(suite);
    const decision = { selected, gate, actualModelSHA256: hash(selected.model), publicHashAfter: hash(published),
      comparisons: suite.map(({before, after}) => ({ opponent: after.opponent, rows: pairedComparison(before, after).map(({differences: _, ...row}) => row) })) };
    assert.equal(hash(published), publicHash);
    writeFileSync(`${out}/decision.json`, JSON.stringify(decision, null, 2));
    status('completed', { decision, reason: gate.passed ? 'Candidate ready for review' : 'Holdout gate not passed; incumbent retained' });
  }
} catch (error) { status('failed', { error: String(error) }); process.exitCode = 1; }
