// 학습한 헤즈업 AI (D-058): 스택별 학습 결과(data/cfr/stack-*.tsv)를 앱이 읽는 전략표 하나로 묶는다.
// 사용: npx tsx scripts/cfr/combine.ts [최소 가중치 비율=1e-7] → public/ai/cfr-hu.json.gz
//  - 평균 전략 가중치가 아주 작은 노드(거의 지나가지 않은 상황)는 뺀다 — 실전에서는 계산 AI가 대신 둔다
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { STACK_BUCKETS, type Thresholds } from '../../src/engine/cfr/abstraction';
import type { CfrStrategyFile } from '../../src/engine/ai/cfr';

const MIN_RATIO = Number(process.argv[2] ?? 1e-7);
const thr: Thresholds = JSON.parse(readFileSync('data/cfr/thresholds.json', 'utf8'));
const tables: Record<string, string>[] = [];
for (const stack of STACK_BUCKETS) {
  const path = `data/cfr/stack-${stack}.tsv`;
  if (!existsSync(path)) throw new Error(`${path} 없음 — train.ts ${stack}부터`);
  const rows = readFileSync(path, 'utf8').trim().split('\n').map((l) => l.split('\t') as [string, string, string]);
  const maxW = rows.reduce((m, r) => Math.max(m, Number(r[1])), 0);
  const t: Record<string, string> = {};
  let kept = 0;
  for (const [key, w, probs] of rows) {
    if (Number(w) < maxW * MIN_RATIO) continue;
    t[key] = probs.split(',').map((x) => Number(x).toString(16).padStart(2, '0')).join('');
    kept++;
  }
  tables.push(t);
  console.log(`${String(stack).padStart(3)}BB: 노드 ${rows.length.toLocaleString()} → ${kept.toLocaleString()}`);
}
const file: CfrStrategyFile = { v: 1, stacks: [...STACK_BUCKETS], thr, tables };
mkdirSync('public/ai', { recursive: true });
const gz = gzipSync(JSON.stringify(file), { level: 9 });
writeFileSync('public/ai/cfr-hu.json.gz', gz);
console.log(`→ public/ai/cfr-hu.json.gz ${(gz.length / 1e6).toFixed(2)}MB`);
