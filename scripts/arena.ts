// AI끼리 헤드리스 대량 대전 → results/arena.csv
// 사용: npx tsx scripts/arena.ts [조합당 매치 수=200] [master]
//   master를 붙이면 학습한 전략표(public/ai/cfr-hu.json.gz, D-058)를 읽어 최강 대 어려움·보통만 → results/arena-master.csv
// 좌석 편향을 없애려고 매치마다 A·B의 좌석을 바꾼다. 승률의 95% 신뢰구간은 Wilson 구간.
import { callingStationPlayer, createAI, type AIPlayer, type CfrStats, type Difficulty } from '../src/engine/ai';
import { loadStrategy } from './cfr/load';
import { playMatch } from '../src/engine/arena';
import { machine, writeCsv } from '../bench/csv';

type Who = Difficulty | 'calling-station';
const NAME: Record<Who, string> = { easy: '쉬움', normal: '보통', hard: '어려움', master: '최강', 'calling-station': '항상 콜' };
const MASTER = process.argv[3] === 'master';
if (MASTER && !loadStrategy()) throw new Error('public/ai/cfr-hu.json.gz 없음 — scripts/cfr/combine.ts 먼저');
const pairs: [Who, Who][] = MASTER ? [['master', 'hard'], ['master', 'normal']] : [
  ['hard', 'normal'],
  ['hard', 'easy'],
  ['normal', 'easy'],
  ['hard', 'calling-station'],
  ['normal', 'calling-station'],
  ['easy', 'calling-station'],
];
const N = Number(process.argv[2] ?? 200);
const make = (w: Who, seed: string): AIPlayer => (w === 'calling-station' ? callingStationPlayer() : createAI(w, seed));

function wilson(k: number, n: number): [number, number] {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}

const rows: Record<string, string | number>[] = [];
for (const [a, b] of pairs) {
  const t0 = performance.now();
  let winsA = 0;
  let hands = 0;
  let capped = 0;
  const table = { decisions: 0, fromTable: 0 };
  for (let i = 0; i < N; i++) {
    const swap = i % 2 === 1;
    const seed = `arena/${a}-${b}/${i}`;
    const pa = make(a, `${seed}/A`);
    const pb = make(b, `${seed}/B`);
    const r = playMatch(swap ? [pb, pa] : [pa, pb], seed, { maxHands: 1000 });
    if ((r.winner === 0) !== swap) winsA++;
    hands += r.hands;
    if (r.capped) capped++;
    // 최강이 전략표로 둔 비율 (나머지는 표에 없는 상황이라 계산 AI가 대신)
    for (const p of [pa, pb]) {
      const st = (p as AIPlayer & { stats?: CfrStats }).stats;
      if (st) {
        table.decisions += st.decisions;
        table.fromTable += st.fromTable;
      }
    }
  }
  const [lo, hi] = wilson(winsA, N);
  const sec = (performance.now() - t0) / 1000;
  rows.push({
    player_a: a, player_b: b, matches: N, wins_a: winsA,
    win_rate_a: (winsA / N).toFixed(3), ci95_low: lo.toFixed(3), ci95_high: hi.toFixed(3),
    avg_hands: (hands / N).toFixed(1), capped, table_ratio: table.decisions ? (table.fromTable / table.decisions).toFixed(3) : '', seconds: sec.toFixed(1), node: machine.node, cpu: machine.cpu,
  });
  console.log(`${NAME[a].padEnd(4)} vs ${NAME[b].padEnd(5)}  A 승률 ${((winsA / N) * 100).toFixed(1)}% [${(lo * 100).toFixed(1)}, ${(hi * 100).toFixed(1)}]  평균 ${(hands / N).toFixed(1)}핸드  ${sec.toFixed(1)}s${table.decisions ? `  전략표 사용 ${((table.fromTable / table.decisions) * 100).toFixed(1)}%` : ''}`);
}
writeCsv(MASTER ? 'results/arena-master.csv' : 'results/arena.csv', rows);
