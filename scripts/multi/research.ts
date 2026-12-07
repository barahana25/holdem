import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pairedComparison, promotionGate, type ArenaReport } from './validation';

// Bounded, predeclared ablation. Never changes a public model or a live server.
const arg = (key: string, fallback: string) => process.argv.find((s) => s.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback;
const id = arg('run-id', 'multi-research-20261203');
assert(/^[A-Za-z0-9_-]+$/.test(id));
const minutes = Number(arg('minutes', '1'));
const devBlocks = Number(arg('dev-blocks', '32'));
const holdoutBlocks = Number(arg('holdout-blocks', '100'));
const extension = Number(arg('extend-minutes', '5'));
assert(Number.isFinite(minutes) && minutes > 0 && Number.isFinite(extension) && extension >= 0 &&
  Number.isSafeInteger(devBlocks) && devBlocks >= 2 && Number.isSafeInteger(holdoutBlocks) && holdoutBlocks >= 2);
const dir = `data/multi-research/${id}`, out = `results/${id}`;
assert(!existsSync(out), 'Use a new experiment ID');
mkdirSync(dir, { recursive: true }); mkdirSync(out, { recursive: true });
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const published = existsSync('public/ai/multi-10max.json.gz') ? 'public/ai/multi-10max.json.gz' : 'public/ai/multi-6max.json.gz';
const publicHash = hash(published);
const incumbent = `${dir}/incumbent.json.gz`; copyFileSync(published, incumbent);
const prior = 'data/multi-10max/multi10-pilot-20261202/pilot-candidate.json.gz';
assert(existsSync(prior), 'Previous pilot candidate is required for this experiment');
copyFileSync(prior, `${dir}/prior.json.gz`);
const state: Record<string, unknown> = { id, pid: process.pid, state: 'starting', minutes, devBlocks, holdoutBlocks, extension,
  published, publicHash, training: [], development: [], candidateSelected: null, promoted: false };
function status(label: string, detail: Record<string, unknown> = {}) {
  Object.assign(state, { state: label, updatedAt: new Date().toISOString() }, detail);
  writeFileSync(`${out}/summary.json.tmp`, JSON.stringify(state, null, 2)); renameSync(`${out}/summary.json.tmp`, `${out}/summary.json`);
  console.log(JSON.stringify({ state: label, ...detail }));
}
async function run(job: string, script: string, args: string[]) {
  assert(!existsSync(`${dir}/stop`), 'Experiment stop requested');
  status('running', { job });
  await new Promise<void>((done, fail) => {
    const log = createWriteStream(`${out}/${job}.log`);
    const child = spawn(process.execPath, ['--max-old-space-size=4096', '--import', 'tsx', script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
    const timer = setTimeout(() => { child.kill(); fail(new Error(`Job time limit: ${job}`)); }, 30 * 60_000);
    child.once('error', (error) => { clearTimeout(timer); log.end(); fail(error); });
    child.once('exit', (code) => { clearTimeout(timer); log.end(); code === 0 ? done() : fail(new Error(`${job} exited ${code}`)); });
  });
}
type Arm = { name: string; model?: string; actions: 'legacy' | 'expanded'; mix: 'legacy' | 'blend' | 'policy'; train?: string };
const arms: Arm[] = [
  { name: 'incumbent', model: incumbent, actions: 'legacy', mix: 'legacy' },
  { name: 'search', actions: 'legacy', mix: 'legacy' },
  { name: 'expanded-search', actions: 'expanded', mix: 'legacy' },
];
const configs = [
  { name: 'visits', retention: 'visits', actions: 'legacy' },
  { name: 'updates', retention: 'updates', actions: 'legacy' },
  { name: 'expanded', retention: 'updates', actions: 'expanded' },
] as const;
for (const mix of ['legacy', 'blend', 'policy'] as const) arms.push({ name: `prior-${mix}`, model: `${dir}/prior.json.gz`, actions: 'legacy', mix });
for (const config of configs) for (const mix of config.name === 'visits' ? ['legacy'] as const : ['legacy', 'blend', 'policy'] as const) {
  arms.push({ name: `${config.name}-${mix}`, model: `${dir}/${config.name}.json.gz`, actions: config.actions, mix, train: config.name });
}
writeFileSync(`${out}/plan.json`, JSON.stringify({ version: 1, arms, configs, minutes, maxNodes: 750000,
  development: { players: [6, 10], opponents: ['hard', 'mixed'], blocks: devBlocks, seed: `${id}/dev/<opponent>` },
  selection: 'Largest equal-cell mean improvement with nonnegative mean against BOTH development opponent families; development is screening only',
  extension: 'If the selected arm was newly trained, continue that checkpoint for extend-minutes before fresh holdout',
  holdout: { players: [2,3,4,5,6,7,8,9,10], opponents: ['hard', 'mixed', 'previous'], blocks: holdoutBlocks, seed: `${id}/holdout/<opponent>` },
  gate: 'Existing promotionGate unchanged: positive overall/6-10 CI lower bounds; all family target means nonnegative; all 27 wide cell lower bounds >= -20 BB/100',
  publication: 'Never automatic. Passing produces a reviewable candidate and inference settings; public model and live processes remain untouched.' }, null, 2));

async function arena(phase: string, opponent: string, arm: Arm, blocks: number, players: string): Promise<ArenaReport> {
  const output = `${out}/${phase}-${opponent}-${arm.name}.json`;
  await run(`${phase}-${opponent}-${arm.name}`, 'scripts/multi/arena.ts', [`--blocks=${blocks}`, `--players=${players}`, `--opponents=${opponent}`,
    `--seed=${id}/${phase}/${opponent}`, `--policy=${arm.model ? 'learned' : 'search'}`, ...(arm.model ? [`--model=${arm.model}`] : []),
    `--actions=${arm.actions}`, `--mix=${arm.mix}`, '--blend=0.25', `--ev-guard=${arm.mix === 'legacy' ? 'on' : 'off'}`, `--output=${output}`]);
  return JSON.parse(readFileSync(output, 'utf8')) as ArenaReport;
}
try {
  for (const config of configs) {
    await run(`train-${config.name}`, 'scripts/multi/train.ts', [String(minutes), `${id}/training`, `--retention=${config.retention}`, `--actions=${config.actions}`,
      `--checkpoint=${dir}/${config.name}.checkpoint.gz`, `--output=${dir}/${config.name}.json.gz`]);
    (state.training as unknown[]).push({ name: config.name, ...JSON.parse(readFileSync(`${dir}/${config.name}.json.gz.status.json`, 'utf8')) });
  }
  const development = new Map<string, { familyMeans: number[]; rows: unknown[] }>();
  for (const opponent of ['hard', 'mixed']) {
    const before = await arena('dev', opponent, arms[0]!, devBlocks, '6,10');
    for (const arm of arms.slice(1)) {
      const after = await arena('dev', opponent, arm, devBlocks, '6,10');
      const rows = pairedComparison(before, after).map(({ differences: _, ...row }) => row);
      const result = development.get(arm.name) ?? { familyMeans: [], rows: [] };
      result.familyMeans.push(rows.reduce((sum, row) => sum + row.improvementBB100, 0) / rows.length);
      result.rows.push({ opponent, rows }); development.set(arm.name, result);
      state.development = [...development].map(([name, value]) => ({ name, ...value }));
      status('screening', { latest: arm.name });
    }
  }
  const ranked = [...development].map(([name, result]) => ({ name, ...result, mean: result.familyMeans.reduce((a,b) => a+b, 0) / 2 }))
    .filter((r) => r.familyMeans.length === 2 && r.familyMeans.every((value) => value >= 0) && r.mean > 0).sort((a,b) => b.mean - a.mean);
  const selected = ranked[0] && arms.find((arm) => arm.name === ranked[0]!.name);
  if (!selected) status('completed', { reason: 'No development candidate improved against both opponent families; no extension or promotion', publicHashAfter: hash(published) });
  else {
    status('selected', { candidateSelected: selected, devMeanBB100: ranked[0]!.mean });
    if (selected.train && extension > 0) {
      await run(`extend-${selected.train}`, 'scripts/multi/train.ts', [String(extension), `${id}/training`, '--resume',
        `--checkpoint=${dir}/${selected.train}.checkpoint.gz`, `--output=${selected.model}`]);
      state.extendedTraining = JSON.parse(readFileSync(`${selected.model}.status.json`, 'utf8'));
    }
    const suite: { before: ArenaReport; after: ArenaReport }[] = [];
    for (const opponent of ['hard', 'mixed', 'previous']) {
      const before = await arena('holdout', opponent, arms[0]!, holdoutBlocks, 'all');
      const after = await arena('holdout', opponent, selected, holdoutBlocks, 'all');
      suite.push({ before, after });
    }
    const gate = promotionGate(suite);
    const decision = { selected, gate, actualModelSHA256: selected.model ? hash(selected.model) : null, publicHashAfter: hash(published),
      candidateIdentity: selected.model ? 'model-file' : 'search-settings',
      comparisons: suite.map(({before, after}) => ({ opponent: after.opponent, rows: pairedComparison(before, after).map(({differences: _, ...row}) => row) })) };
    assert.equal(hash(published), publicHash, 'Published model changed during experiment');
    writeFileSync(`${out}/decision.json`, JSON.stringify(decision, null, 2));
    status('completed', { decision, reason: gate.passed ? 'Candidate passed; ready for runtime configuration review' : 'Holdout promotion gate not passed; incumbent retained' });
  }
} catch (error) { status('failed', { error: String(error) }); process.exitCode = 1; }
