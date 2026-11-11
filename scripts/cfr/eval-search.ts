// 리버 실시간 풀이(D-059) 효과 측정: 최강(풀이 켬) vs 상대(blueprint = 최강 풀이 끔 | hard = 어려움)
// 여러 프로세스로 나눠 돌릴 수 있다: npx tsx scripts/cfr/eval-search.ts <매치 수> <상대> [조각 번호=0] [조각 수=1] [반복=200]
//   → data/cfr/eval-<상대>-<조각>.json, 조각을 다 모으면 summarize로 합친다: npx tsx scripts/cfr/eval-search.ts summarize <상대>
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createAI, createCfrAI } from '../../src/engine/ai';
import { playMatch } from '../../src/engine/arena';
import { loadStrategy } from './load';

function wilson(k: number, n: number): [number, number] {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}

if (process.argv[2] === 'summarize') {
  const opp = process.argv[3]!;
  const parts = readdirSync('data/cfr').filter((f) => f.startsWith(`eval-${opp}-`) && f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`data/cfr/${f}`, 'utf8')));
  const sum = (k: string) => parts.reduce((a, p) => a + p[k], 0);
  const n = sum('matches');
  const w = sum('wins');
  const [lo, hi] = wilson(w, n);
  console.log(`최강+리버풀이 vs ${opp}: ${n}판 승률 ${((w / n) * 100).toFixed(1)}% [${(lo * 100).toFixed(1)}, ${(hi * 100).toFixed(1)}]  리버 풀이 ${sum('searched')}번 / 결정 ${sum('decisions')}  풀이당 ${(sum('searchMs') / Math.max(1, sum('searched'))).toFixed(0)}ms`);
  mkdirSync('results', { recursive: true });
  writeFileSync(`results/search-vs-${opp}.json`, JSON.stringify({ opponent: opp, matches: n, wins: w, winRate: w / n, ci95: [lo, hi], searched: sum('searched'), decisions: sum('decisions'), msPerSearch: sum('searchMs') / Math.max(1, sum('searched')) }, null, 1));
  process.exit(0);
}

const N = Number(process.argv[2]);
const opp = process.argv[3] as 'blueprint' | 'hard';
const shard = Number(process.argv[4] ?? 0);
const shards = Number(process.argv[5] ?? 1);
const iterations = Number(process.argv[6] ?? 200);
if (!loadStrategy()) throw new Error('전략표 없음');

let wins = 0;
let matches = 0;
let decisions = 0;
let searched = 0;
let searchMs = 0;
const t0 = performance.now();
for (let i = shard; i < N; i += shards) {
  const seed = `search/${opp}/${i}`;
  const me = createCfrAI(`${seed}/A`, undefined, { search: true, iterations });
  // 리버 풀이에 쓴 시간: 풀이가 일어난 결정만 따로 잰다
  const decide = me.decide;
  me.decide = (view) => {
    const before = me.stats.searched;
    const t = performance.now();
    const d = decide(view);
    if (me.stats.searched > before) searchMs += performance.now() - t;
    return d;
  };
  const other = opp === 'blueprint' ? createCfrAI(`${seed}/B`, undefined, { search: false }) : createAI('hard', `${seed}/B`);
  const swap = i % 2 === 1;
  const r = playMatch(swap ? [other, me] : [me, other], seed, { maxHands: 1000 });
  if ((r.winner === 0) !== swap) wins++;
  matches++;
  decisions += me.stats.decisions;
  searched += me.stats.searched;
}
mkdirSync('data/cfr', { recursive: true });
writeFileSync(`data/cfr/eval-${opp}-${shard}.json`, JSON.stringify({ matches, wins, decisions, searched, searchMs }));
console.log(`[${opp} ${shard}/${shards}] ${matches}판 ${wins}승 리버 풀이 ${searched}번 ${((performance.now() - t0) / 1000).toFixed(0)}s`);
