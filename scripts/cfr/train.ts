// 학습한 헤즈업 AI (D-058): 스택 하나에 대한 외부 샘플링 MCCFR (Lanctot 2009) + 선형 가중 평균 전략.
// 사용: npx tsx scripts/cfr/train.ts <스택BB> <분> [저장 간격 분=15]
//   → data/cfr/stack-<BB>.tsv  (줄마다: 키 \t 평균 전략 가중치 합 \t 확률(0~255, 쉼표))
// 카드 묶음 경계는 prep.ts가 만든 data/cfr/thresholds.json을 쓴다 (모든 스택이 같은 경계).
import { createWriteStream, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { type AbsState, applyCode, cardBucket, type Code, infoKey, initialState, legalCodes, type Thresholds, utility } from '../../src/engine/cfr/abstraction';
import { evaluateFast } from '../../src/engine/evaluator/fast';

const STACK = Number(process.argv[2]);
const MINUTES = Number(process.argv[3] ?? 10);
const SAVE_EVERY = Number(process.argv[4] ?? 15) * 60_000;
if (!STACK) throw new Error('사용: train.ts <스택BB> <분>');
const thr: Thresholds = JSON.parse(readFileSync('data/cfr/thresholds.json', 'utf8'));
const OUT = `data/cfr/stack-${STACK}.tsv`;

/** 노드: [후회 n개, 평균 전략 가중치 n개] */
const nodes = new Map<string, Float64Array>();
function node(key: string, n: number): Float64Array {
  let x = nodes.get(key);
  if (!x) {
    x = new Float64Array(2 * n);
    nodes.set(key, x);
  }
  return x;
}

/** 후회 맞추기: 양의 후회에 비례, 모두 0 이하면 균등 */
function strategyOf(x: Float64Array, n: number, out: Float64Array): void {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += x[i]! > 0 ? x[i]! : 0;
  for (let i = 0; i < n; i++) out[i] = sum > 0 ? (x[i]! > 0 ? x[i]! / sum : 0) : 1 / n;
}

// ── 한 판의 카드 ──
let seed = (Date.now() ^ (STACK * 7919)) >>> 0;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const deck = Array.from({ length: 52 }, (_, i) => i);
const hole: [[number, number], [number, number]] = [[0, 0], [0, 0]];
const board: number[] = [0, 0, 0, 0, 0];
const buckets: [Int32Array, Int32Array] = [new Int32Array(4), new Int32Array(4)];
let cmp = 0;
const ev = new Int32Array(7);

function newDeal(): void {
  for (let i = 0; i < 9; i++) {
    const j = i + Math.floor(rnd() * (52 - i));
    const t = deck[i]!;
    deck[i] = deck[j]!;
    deck[j] = t;
  }
  hole[0][0] = deck[0]!;
  hole[0][1] = deck[1]!;
  hole[1][0] = deck[2]!;
  hole[1][1] = deck[3]!;
  for (let k = 0; k < 5; k++) board[k] = deck[4 + k]!;
  buckets[0].fill(-1);
  buckets[1].fill(-1);
  for (let k = 0; k < 5; k++) ev[2 + k] = board[k]!;
  ev[0] = hole[0][0];
  ev[1] = hole[0][1];
  const a = evaluateFast(ev, 7);
  ev[0] = hole[1][0];
  ev[1] = hole[1][1];
  const b = evaluateFast(ev, 7);
  cmp = a > b ? 1 : a < b ? -1 : 0;
}
const BOARD_LEN = [0, 3, 4, 5];
function bucketOf(p: 0 | 1, street: number): number {
  let b = buckets[p][street]!;
  if (b < 0) {
    b = cardBucket(hole[p], board.slice(0, BOARD_LEN[street]), thr);
    buckets[p][street] = b;
  }
  return b;
}

let T = 1;
const sigma = new Float64Array(8);

function traverse(s: AbsState, p: 0 | 1): number {
  if (s.end) return utility(s, p, cmp);
  const who = s.toAct;
  const codes = legalCodes(s);
  const n = codes.length;
  const x = node(infoKey(s, bucketOf(who, s.street)), n);
  strategyOf(x, n, sigma);
  if (who === p) {
    const strat = sigma.slice(0, n);
    const u = new Float64Array(n);
    let nodeU = 0;
    for (let i = 0; i < n; i++) {
      u[i] = traverse(applyCode(s, codes[i] as Code), p);
      nodeU += strat[i]! * u[i]!;
    }
    for (let i = 0; i < n; i++) x[i]! += u[i]! - nodeU;
    return nodeU;
  }
  // 상대 차례: 평균 전략을 쌓고(선형 가중) 지금 전략대로 한 행동만 표본
  const r = rnd();
  let acc = 0;
  let pick = -1;
  for (let i = 0; i < n; i++) {
    x[n + i]! += T * sigma[i]!;
    acc += sigma[i]!;
    if (pick < 0 && r < acc) pick = i;
  }
  return traverse(applyCode(s, codes[pick < 0 ? n - 1 : pick] as Code), p);
}

let saves = 0;
function save(final: boolean): void {
  mkdirSync('data/cfr', { recursive: true });
  // 저장마다 다른 임시 파일 — 앞선 저장이 끝나기 전에 다음 저장이 오면 같은 이름을 두고 겨뤘다 (최종 저장 때 ENOENT로 멈춤)
  const tmp = `${OUT}.${++saves}.tmp`;
  const w = createWriteStream(tmp);
  for (const [key, x] of nodes) {
    const n = x.length / 2;
    let tot = 0;
    for (let i = 0; i < n; i++) tot += x[n + i]!;
    if (tot <= 0) continue;
    const q: number[] = [];
    for (let i = 0; i < n; i++) q.push(Math.round((x[n + i]! / tot) * 255));
    w.write(`${key}\t${tot.toExponential(3)}\t${q.join(',')}\n`);
  }
  w.end(() => {
    renameSync(tmp, OUT);
    console.log(`${final ? '최종' : '중간'} 저장 ${OUT} (노드 ${nodes.size.toLocaleString()})`);
  });
}

const t0 = Date.now();
let lastLog = t0;
let lastSave = t0;
const root = initialState(STACK);
const DISCOUNT_EVERY = 50_000;
while (Date.now() - t0 < MINUTES * 60_000) {
  newDeal();
  traverse(root, 0);
  traverse(root, 1);
  T++;
  // 선형 CFR: 학습 전반부에는 주기적으로 지난 후회·평균을 깎아 초반의 나쁜 전략 영향을 줄인다
  if (T % DISCOUNT_EVERY === 0 && Date.now() - t0 < (MINUTES * 60_000) / 2) {
    const k = T / DISCOUNT_EVERY;
    const d = k / (k + 1);
    for (const x of nodes.values()) for (let i = 0; i < x.length; i++) x[i]! *= d;
  }
  const now = Date.now();
  if (now - lastLog > 30_000) {
    console.log(`[${STACK}BB] ${((now - t0) / 60000).toFixed(1)}분 반복 ${T.toLocaleString()} (${Math.round(T / ((now - t0) / 1000))}/s) 노드 ${nodes.size.toLocaleString()} 메모리 ${Math.round(process.memoryUsage().heapUsed / 1e6)}MB`);
    lastLog = now;
  }
  if (now - lastSave > SAVE_EVERY) {
    save(false);
    lastSave = now;
  }
}
save(true);
