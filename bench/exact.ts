// 완전 탐색 소요 시간 → results/exact_timing.csv
//   spectator : 관전 시점(양쪽 카드 공개) — 화면의 "관전 모드" 계산
//   player    : 플레이어 시점(상대 카드 모름) — 몬테카를로 참값 계산
import { parseCards } from '../src/engine/cards';
import { exactEquity, exactVsRandom } from '../src/engine/equity';
import { machine, writeCsv } from './csv';

const RUNS = 5;
const hero = parseCards('As Ks');
const villain = parseCards('Qh Qd');
const fullBoard = parseCards('Qs 7c 2d 9h 4s');
const streets = [
  ['preflop', 0],
  ['flop', 3],
  ['turn', 4],
  ['river', 5],
] as const;

const rows: Record<string, string | number>[] = [];

function measure(mode: string, street: string, fn: () => { n: number; equity: number }) {
  fn(); // 워밍업
  const times: number[] = [];
  let n = 0;
  let equity = 0;
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    const r = fn();
    times.push(performance.now() - t);
    n = r.n;
    equity = r.equity;
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(RUNS / 2)]!;
  rows.push({
    mode, street, combos: n,
    equity: equity.toFixed(6),
    median_ms: median.toFixed(2),
    min_ms: times[0]!.toFixed(2),
    max_ms: times.at(-1)!.toFixed(2),
    node: machine.node, cpu: machine.cpu,
  });
  console.log(`${mode.padEnd(9)} ${street.padEnd(7)} ${n.toLocaleString().padStart(11)}가지  ${median.toFixed(1).padStart(8)} ms  승률 ${(equity * 100).toFixed(2)}%`);
}

for (const [street, k] of streets) {
  const board = fullBoard.slice(0, k);
  measure('spectator', street, () => exactEquity(hero, villain, board));
}
for (const [street, k] of streets.slice(1)) {
  const board = fullBoard.slice(0, k);
  measure('player', street, () => exactVsRandom(hero, board));
}

writeCsv('results/exact_timing.csv', rows);
