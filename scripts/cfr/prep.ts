// 학습한 헤즈업 AI (D-058) 준비: 플랍·턴·리버 카드 묶음 경계(이길 확률 분위수)를 정한다.
// 사용: npx tsx scripts/cfr/prep.ts [스트리트당 표본=4000] → data/cfr/thresholds.json
import { mkdirSync, writeFileSync } from 'node:fs';
import { BUCKETS, handStrength } from '../../src/engine/cfr/abstraction';

const N = Number(process.argv[2] ?? 4000);
let seed = 12345;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);

function deal(k: number): number[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rnd() * (52 - i));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck.slice(0, k);
}

function quantiles(xs: number[]): number[] {
  const s = [...xs].sort((a, b) => a - b);
  return Array.from({ length: BUCKETS - 1 }, (_, i) => s[Math.floor(((i + 1) * s.length) / BUCKETS)]!);
}

const out: Record<string, number[]> = {};
for (const [name, n] of [['flop', 3], ['turn', 4], ['river', 5]] as const) {
  const t0 = performance.now();
  const xs: number[] = [];
  for (let i = 0; i < N; i++) {
    const c = deal(2 + n);
    xs.push(handStrength(c.slice(0, 2), c.slice(2)));
  }
  out[name] = quantiles(xs);
  console.log(`${name}: ${N}개 ${((performance.now() - t0) / 1000).toFixed(1)}s  경계 ${out[name]!.map((x) => x.toFixed(3)).join(' ')}`);
}
mkdirSync('data/cfr', { recursive: true });
writeFileSync('data/cfr/thresholds.json', JSON.stringify(out));
console.log('→ data/cfr/thresholds.json');
