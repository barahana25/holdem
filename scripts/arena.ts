// AI끼리 헤드리스 대량 대전 → results/arena.csv
// 사용: npx tsx scripts/arena.ts [조합당 매치 수=200]
// 좌석 편향을 없애려고 매치마다 A·B의 좌석을 바꾼다. 승률의 95% 신뢰구간은 Wilson 구간.
import { callingStationPlayer, createAI, type AIPlayer, type Difficulty } from '../src/engine/ai';
import { playMatch } from '../src/engine/arena';
import { machine, writeCsv } from '../bench/csv';

type Who = Difficulty | 'calling-station';
const NAME: Record<Who, string> = { easy: '쉬움', normal: '보통', hard: '어려움', 'calling-station': '항상 콜' };
const pairs: [Who, Who][] = [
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
  for (let i = 0; i < N; i++) {
    const swap = i % 2 === 1;
    const seed = `arena/${a}-${b}/${i}`;
    const pa = make(a, `${seed}/A`);
    const pb = make(b, `${seed}/B`);
    const r = playMatch(swap ? [pb, pa] : [pa, pb], seed, { maxHands: 1000 });
    if ((r.winner === 0) !== swap) winsA++;
    hands += r.hands;
    if (r.capped) capped++;
  }
  const [lo, hi] = wilson(winsA, N);
  const sec = (performance.now() - t0) / 1000;
  rows.push({
    player_a: a, player_b: b, matches: N, wins_a: winsA,
    win_rate_a: (winsA / N).toFixed(3), ci95_low: lo.toFixed(3), ci95_high: hi.toFixed(3),
    avg_hands: (hands / N).toFixed(1), capped, seconds: sec.toFixed(1), node: machine.node, cpu: machine.cpu,
  });
  console.log(`${NAME[a].padEnd(4)} vs ${NAME[b].padEnd(5)}  A 승률 ${((winsA / N) * 100).toFixed(1)}% [${(lo * 100).toFixed(1)}, ${(hi * 100).toFixed(1)}]  평균 ${(hands / N).toFixed(1)}핸드  ${sec.toFixed(1)}s`);
}
writeCsv('results/arena.csv', rows);
