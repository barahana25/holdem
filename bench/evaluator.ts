// 족보 판별기 속도 비교 → results/evaluator_bench.csv (D-005)
//   naive-21      : 7장 중 21조합 × 정렬 기반 5장 판정 (evaluateNaive)
//   combo21-fast5 : 21조합은 그대로, 5장 판정만 비트마스크 판정기 → "조합 탐색 자체의 비용" 분리
//   bitmask-7     : 비트마스크로 7장 한 번에 판정 (evaluateFast)
import { shuffledDeck } from '../src/engine/deck';
import { evaluateFast, evaluateNaive } from '../src/engine/evaluator';
import { createRng } from '../src/engine/rng';
import { machine, writeCsv } from './csv';

const HANDS = 300_000;
const RUNS = 5;

const rng = createRng('evaluator-bench');
const pool = new Uint8Array(HANDS * 7);
for (let i = 0; i < HANDS; i++) pool.set(shuffledDeck(rng).slice(0, 7), i * 7);

const hand = (i: number) => Array.from(pool.subarray(i * 7, i * 7 + 7));
const hands = Array.from({ length: HANDS }, (_, i) => hand(i));

const five = [0, 0, 0, 0, 0];
function combo21Fast5(c: number[]): number {
  let best = 0;
  for (let a = 0; a < 7; a++)
    for (let b = a + 1; b < 7; b++)
      for (let d = b + 1; d < 7; d++)
        for (let e = d + 1; e < 7; e++)
          for (let f = e + 1; f < 7; f++) {
            five[0] = c[a]!; five[1] = c[b]!; five[2] = c[d]!; five[3] = c[e]!; five[4] = c[f]!;
            const s = evaluateFast(five, 5);
            if (s > best) best = s;
          }
  return best;
}

const evaluators: [string, (i: number) => number][] = [
  ['naive-21', (i) => evaluateNaive(hands[i]!)],
  ['combo21-fast5', (i) => combo21Fast5(hands[i]!)],
  ['bitmask-7', (i) => evaluateFast(hands[i]!, 7)],
];

const rows: Record<string, string | number>[] = [];
const checksums = new Map<string, number>();

for (const [name, fn] of evaluators) {
  // 워밍업 (JIT 최적화)
  for (let i = 0; i < 20_000; i++) fn(i);
  for (let run = 1; run <= RUNS; run++) {
    let sum = 0;
    const t0 = performance.now();
    for (let i = 0; i < HANDS; i++) sum = (sum + fn(i)) | 0;
    const ms = performance.now() - t0;
    checksums.set(name, sum);
    rows.push({
      evaluator: name,
      hands: HANDS,
      run,
      total_ms: ms.toFixed(1),
      evals_per_sec: Math.round((HANDS / ms) * 1000),
      ns_per_eval: ((ms * 1e6) / HANDS).toFixed(1),
      node: machine.node,
      cpu: machine.cpu,
    });
  }
  const r = rows.filter((x) => x.evaluator === name).map((x) => Number(x.evals_per_sec));
  console.log(`${name.padEnd(14)} 중앙값 ${r.sort((a, b) => a - b)[Math.floor(r.length / 2)]!.toLocaleString()} 판정/초`);
}

// 세 판별기가 같은 결과를 냈는지 (최적화로 계산이 생략되지 않았는지도 함께 확인)
if (new Set(checksums.values()).size !== 1) throw new Error(`체크섬 불일치: ${[...checksums]}`);

writeCsv('results/evaluator_bench.csv', rows);
