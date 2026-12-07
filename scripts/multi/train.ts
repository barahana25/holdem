import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { MultiTrainer, type Checkpoint } from './trainer';

// Candidate-only output: training never overwrites the deployed incumbent.
const arg = (name: string, fallback: string) => process.argv.find((s) => s.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const minutes = Number(process.argv[2] ?? 5);
const seed = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'multi-10max-v3';
const maxIterations = Number(arg('iterations', 'Infinity'));
const snapshotMinutes = Number(arg('snapshot-minutes', '15'));
if (!Number.isFinite(minutes) || minutes <= 0 || !(maxIterations > 0) ||
  (Number.isFinite(maxIterations) && !Number.isSafeInteger(maxIterations)) || !Number.isFinite(snapshotMinutes) || snapshotMinutes <= 0) throw new Error('학습 시간/반복 수 오류');
const path = arg('checkpoint', 'data/multi-10max/checkpoint.json.gz');
const output = arg('output', 'data/multi-10max/candidate.json.gz');
if ([path, output].some((p) => resolve(p).toLowerCase().startsWith((resolve('public') + sep).toLowerCase()))) throw new Error('학습 출력은 public 밖에 저장하세요. 평가 후 배포합니다');
if (resolve(path) === resolve(output)) throw new Error('모델과 체크포인트 경로가 같을 수 없습니다');
const resume = process.argv.includes('--resume');
if (resume && !existsSync(path)) throw new Error('재개할 체크포인트가 없습니다');
if (!resume && (existsSync(path) || existsSync(output))) throw new Error('기존 학습이 있습니다. --resume 또는 새 경로를 사용하세요');
if (!['linear', 'uniform'].includes(arg('weighting', 'linear'))) throw new Error('학습 가중치 오류');
const trainer = resume
  ? MultiTrainer.restore(JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as Checkpoint)
  : new MultiTrainer(seed, { maxNodes: Number(arg('max-nodes', '750000')), linear: arg('weighting', 'linear') === 'linear',
    players: arg('players', '2,3,4,5,6,7,8,9,10').split(',').map(Number),
    retention: arg('retention', 'visits') as 'visits' | 'updates', actionSet: arg('actions', 'legacy') as 'legacy' | 'expanded' });
if (resume) {
  for (const [flag, value] of [['retention', trainer.options.retention], ['actions', trainer.options.actionSet], ['max-nodes', String(trainer.options.maxNodes)],
    ['players', trainer.options.players.join(',')], ['weighting', trainer.options.linear ? 'linear' : 'uniform']]) {
    if (process.argv.some((s) => s.startsWith(`--${flag}=`)) && arg(flag!, '') !== value) throw new Error('재개 시 학습 설정을 바꿀 수 없습니다');
  }
}
mkdirSync(dirname(path), { recursive: true });
mkdirSync(dirname(output), { recursive: true });
const start = Date.now(), end = start + minutes * 60_000;
const initial = trainer.iterations;
let logAt = start, saveAt = start, snapshotAt = start;
const writeAtomic = (file: string, data: string | Buffer) => { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); };
const status = (state: string) => ({ state, seed: trainer.seed, iterations: trainer.iterations, additionalIterations: trainer.iterations - initial,
  nodes: trainer.nodes.size, evicted: trainer.evicted, seconds: Math.round((Date.now() - start) / 1000), requestedMinutes: minutes,
  heapMB: Math.round(process.memoryUsage().heapUsed / 1024 ** 2), checkpoint: path, candidate: output, pid: process.pid,
  diagnostics: trainer.diagnostics(), options: trainer.options });
const save = (snapshot: boolean, state: string) => {
  writeAtomic(path, gzipSync(JSON.stringify(trainer.checkpoint()), { level: 1 }));
  const policy = trainer.export();
  if (Object.keys(policy.entries).length) {
    const data = gzipSync(JSON.stringify(policy));
    writeAtomic(output, data);
    if (snapshot) writeAtomic(`${output}.${trainer.iterations}.gz`, data);
  }
  const report = { ...status(state), exported: Object.keys(policy.entries).length };
  writeAtomic(`${output}.status.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
};
let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
console.log(JSON.stringify({ ...status('running'), options: trainer.options }));
while (!stopping && Date.now() < end && trainer.iterations - initial < maxIterations) {
  trainer.step();
  if (Date.now() - logAt >= 10_000) { console.log(JSON.stringify(status('running'))); logAt = Date.now(); }
  if (existsSync(`${path}.stop`)) stopping = true;
  if (Date.now() - saveAt >= 60_000) {
    const snapshot = Date.now() - snapshotAt >= snapshotMinutes * 60_000;
    save(snapshot, 'running'); saveAt = Date.now(); if (snapshot) snapshotAt = Date.now();
  }
  if (trainer.iterations % 100 === 0) await new Promise<void>((done) => setImmediate(done));
}
save(true, stopping ? 'stopped' : 'completed');
