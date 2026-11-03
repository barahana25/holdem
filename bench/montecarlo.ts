// 몬테카를로 반복 횟수별 오차·소요 시간 → results/mc_error.csv
// 참값: 플랍 이후는 플레이어 시점 완전 탐색(exactVsRandom),
//       프리플랍은 완전 탐색이 약 21억 조합이라 500만 회 몬테카를로로 대신한다 (표준오차 약 0.02%p)
import { formatCards, parseCards } from '../src/engine/cards';
import { exactVsRandom, monteCarloEquity } from '../src/engine/equity';
import { machine, writeCsv } from './csv';

const ITERATIONS = [100, 300, 1_000, 3_000, 10_000, 30_000, 100_000];
const RUNS = 30;

const scenarios: { id: string; street: string; hero: string; board: string; note: string }[] = [
  { id: 'P1', street: 'preflop', hero: 'As Ah', board: '', note: '포켓 에이스' },
  { id: 'P2', street: 'preflop', hero: 'Ks Qs', board: '', note: 'KQ 수티드' },
  { id: 'P3', street: 'preflop', hero: '7c 2d', board: '', note: '최약 핸드' },
  { id: 'F1', street: 'flop', hero: 'Ah Kh', board: 'Qh 7h 2c', note: '넛 플러시 드로우' },
  { id: 'F2', street: 'flop', hero: '9s 9d', board: '9h 5c 2d', note: '셋' },
  { id: 'T1', street: 'turn', hero: 'Jc Tc', board: '9c 8d 2h 3s', note: '양방 스트레이트 드로우' },
  { id: 'R1', street: 'river', hero: 'Ad Qc', board: 'As 7h 4d 9s 2c', note: '탑 페어' },
];

const rows: Record<string, string | number>[] = [];

for (const s of scenarios) {
  const hero = parseCards(s.hero);
  const board = parseCards(s.board);
  const t0 = performance.now();
  const ref =
    board.length >= 3
      ? exactVsRandom(hero, board)
      : monteCarloEquity({ hero, board, seed: `ref/${s.id}`, iterations: 5_000_000 });
  const refMs = performance.now() - t0;
  console.log(
    `${s.id} ${formatCards(hero)} | ${formatCards(board) || '-'}  참값 ${(ref.equity * 100).toFixed(3)}% ` +
      `(${ref.exhaustive ? `완전 탐색 ${ref.n.toLocaleString()}가지` : '몬테카를로 500만 회'}, ${refMs.toFixed(0)}ms)`,
  );

  for (const iterations of ITERATIONS) {
    const errors: number[] = [];
    let seSum = 0;
    let covered = 0;
    let ms = 0;
    for (let run = 0; run < RUNS; run++) {
      const t = performance.now();
      const r = monteCarloEquity({ hero, board, seed: `${s.id}/${iterations}/${run}`, iterations });
      ms += performance.now() - t;
      const err = r.equity - ref.equity;
      errors.push(err);
      seSum += r.se;
      if (Math.abs(err) <= r.halfWidth) covered++;
    }
    const abs = errors.map(Math.abs);
    rows.push({
      scenario: s.id,
      note: s.note,
      street: s.street,
      hero: s.hero,
      board: s.board,
      reference_equity: ref.equity.toFixed(6),
      reference_method: ref.exhaustive ? 'exact' : 'mc-5M',
      iterations,
      runs: RUNS,
      mean_abs_error: (abs.reduce((a, b) => a + b, 0) / RUNS).toFixed(6),
      max_abs_error: Math.max(...abs).toFixed(6),
      rmse: Math.sqrt(errors.reduce((a, e) => a + e * e, 0) / RUNS).toFixed(6),
      mean_reported_se: (seSum / RUNS).toFixed(6),
      ci95_coverage: (covered / RUNS).toFixed(3),
      mean_ms: (ms / RUNS).toFixed(3),
      node: machine.node,
      cpu: machine.cpu,
    });
  }
}

// 반복 횟수별 전체 평균 요약
console.log('\n반복 횟수 | 평균 절대오차(%p) | 보고된 표준오차(%p) | 95% 구간 적중률 | 평균 시간(ms)');
for (const it of ITERATIONS) {
  const rs = rows.filter((r) => r.iterations === it);
  const avg = (k: string) => rs.reduce((a, r) => a + Number(r[k]), 0) / rs.length;
  console.log(
    `${String(it).padStart(9)} | ${(avg('mean_abs_error') * 100).toFixed(3).padStart(16)} | ${(avg('mean_reported_se') * 100).toFixed(3).padStart(18)} | ${(avg('ci95_coverage') * 100).toFixed(1).padStart(13)}% | ${avg('mean_ms').toFixed(2).padStart(10)}`,
  );
}

writeCsv('results/mc_error.csv', rows);
