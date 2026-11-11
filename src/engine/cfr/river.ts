import type { Card } from '../cards';
import { evaluateFast } from '../evaluator/fast';

// 리버 실시간 풀이 (D-059): 리버 시작 시점의 두 사람 패 분포(1,326 조합 가중치)와 실제 칩 크기로
// 리버 베팅 트리를 만들고, 모든 패를 벡터로 한꺼번에 CFR+로 푼다. 단위는 실제 칩.
//  - 트리: 체크/콜·폴드·베팅(½팟·1팟)·레이즈(1팟, 상한 2번)·올인 + 이미 일어난 실제 행동의 금액(트리에 없으면 끼워 넣는다)
//  - 쇼다운 값: 패를 강도순으로 정렬해 누적합으로 O(n), 카드가 겹치는 조합은 빼고(블로커) 계산

/** 1,326 조합 번호 ↔ 카드 두 장 */
export const COMBOS: [Card, Card][] = [];
const COMBO_ID = new Int32Array(52 * 52).fill(-1);
for (let a = 0; a < 52; a++)
  for (let b = a + 1; b < 52; b++) {
    COMBO_ID[a * 52 + b] = COMBO_ID[b * 52 + a] = COMBOS.length;
    COMBOS.push([a, b]);
  }
export const comboId = (a: Card, b: Card): number => COMBO_ID[a * 52 + b]!;

/** 리버 행동 (스트리트 베팅 총액 to는 칩) */
export interface RiverAction {
  kind: 'fold' | 'call' | 'raise';
  /** 행동 후 이 사람의 리버 베팅 총액 */
  to: number;
}

interface Node {
  /** 'act'는 player가 둔다, 'fold'는 folder가 접었다, 'show'는 쇼다운 */
  type: 'act' | 'fold' | 'show';
  player: 0 | 1;
  folder: 0 | 1;
  /** 두 사람의 리버 베팅 */
  bets: [number, number];
  actions: RiverAction[];
  children: Node[];
  /** 패마다 행동별 후회·평균 전략 (n × actions) */
  regret: Float64Array;
  avg: Float64Array;
}

export interface RiverInput {
  board: readonly Card[];
  /** 리버 시작 때 두 사람이 이미 낸 칩 (같다고 본다) */
  potEach: number;
  /** 리버 시작 때 유효 스택(칩) */
  stack: number;
  /** 최소 베팅 단위 (빅 블라인드) */
  bb: number;
  /** 리버에서 먼저 두는 사람 (0/1은 풀이 안의 이름일 뿐) */
  first: 0 | 1;
  /** 두 사람의 패 분포 (1,326 조합 가중치, 보드와 겹치면 0) */
  ranges: [Float64Array, Float64Array];
  /** 리버에서 이미 일어난 행동 (먼저 두는 사람부터 번갈아) */
  path: RiverAction[];
  iterations?: number;
  /** 분포에서 아주 작더라도 빼지 않을 조합 (지금 둘 사람의 실제 패) */
  keep?: number;
}

export interface RiverResult {
  /** 지금 둘 사람이 고를 수 있는 행동 */
  actions: RiverAction[];
  /** 조합 번호 → 행동별 확률 (평균 전략) */
  strategy(combo: number): number[];
  nodes: number;
}

const BET_FRACS = [0.5, 1];
const RAISE_FRACS = [1];
const RAISE_CAP = 2;

function makeNode(type: Node['type'], player: 0 | 1, bets: [number, number], folder: 0 | 1 = 0): Node {
  return { type, player, folder, bets, actions: [], children: [], regret: new Float64Array(0), avg: new Float64Array(0) };
}

/** 리버 트리. forced: 이미 일어난 행동의 금액을 그 자리에 반드시 넣는다 */
function build(inp: RiverInput, nHands: number): { root: Node; count: number } {
  let count = 0;
  const S = inp.stack;
  const rec = (player: 0 | 1, bets: [number, number], acted: [boolean, boolean], raises: number, depth: number, onPath: boolean): Node => {
    count++;
    const n = makeNode('act', player, bets);
    const o = (1 - player) as 0 | 1;
    const maxBet = Math.max(bets[0], bets[1]);
    const toCall = maxBet - bets[player];
    const pot = 2 * inp.potEach + bets[0] + bets[1];
    const acts: RiverAction[] = [];
    if (toCall > 0) acts.push({ kind: 'fold', to: bets[player] });
    acts.push({ kind: 'call', to: maxBet });
    const canRaise = bets[player] + toCall < S && bets[o] < S;
    if (canRaise) {
      const minTo = maxBet + Math.max(inp.bb, maxBet - Math.min(bets[0], bets[1]));
      const fracs = maxBet === 0 ? BET_FRACS : RAISE_FRACS;
      if (raises < RAISE_CAP)
        for (const f of fracs) {
          const to = Math.max(Math.round(maxBet + f * (pot + toCall)), minTo);
          if (to < S && !acts.some((a) => a.kind === 'raise' && Math.abs(a.to - to) < inp.bb / 2)) acts.push({ kind: 'raise', to });
        }
      acts.push({ kind: 'raise', to: S });
    }
    // 실제로 일어난 행동이 트리에 없으면 끼워 넣는다 (상대가 낸 금액 그대로)
    const forced = onPath ? inp.path[depth] : undefined;
    if (forced && forced.kind === 'raise' && !acts.some((a) => a.kind === 'raise' && Math.abs(a.to - forced.to) < 0.5)) {
      acts.push(forced);
      acts.sort((a, b) => (a.kind === 'raise' && b.kind === 'raise' ? a.to - b.to : 0));
    }
    n.actions = acts;
    for (const a of acts) {
      if (a.kind === 'fold') {
        count++;
        n.children.push(makeNode('fold', player, bets, player));
        continue;
      }
      const nb: [number, number] = [bets[0], bets[1]];
      nb[player] = a.to;
      const na: [boolean, boolean] = [acted[0], acted[1]];
      na[player] = true;
      const raised = a.to > maxBet;
      if (raised) na[o] = false;
      const closed = na[0] && na[1] && nb[0] === nb[1];
      // 올인 콜 등으로 둘 다 더 낼 수 없으면 쇼다운
      if (closed || (a.kind === 'call' && nb[player] >= S)) {
        count++;
        n.children.push(makeNode('show', player, nb));
      } else {
        const next = onPath && !!forced && forced.kind === a.kind && (a.kind !== 'raise' || Math.abs(a.to - forced.to) < 0.5);
        n.children.push(rec(o, nb, na, raised ? raises + 1 : raises, depth + 1, next));
      }
    }
    n.regret = new Float64Array(nHands * acts.length);
    n.avg = new Float64Array(nHands * acts.length);
    return n;
  };
  return { root: rec(inp.first, [0, 0], [false, false], 0, 0, true), count };
}

export function solveRiver(inp: RiverInput): RiverResult | null {
  // 보드와 겹치지 않고, 두 분포 중 하나에서라도 무시할 수 없는 조합만 (계산량을 줄인다)
  const blocked = new Set(inp.board);
  let maxW = 0;
  for (let c = 0; c < COMBOS.length; c++) maxW = Math.max(maxW, inp.ranges[0][c]!, inp.ranges[1][c]!);
  const hands: number[] = [];
  for (let c = 0; c < COMBOS.length; c++) {
    const [a, b] = COMBOS[c]!;
    if (blocked.has(a) || blocked.has(b)) continue;
    if (c === inp.keep || inp.ranges[0][c]! > maxW * 1e-3 || inp.ranges[1][c]! > maxW * 1e-3) hands.push(c);
  }
  const n = hands.length;
  const r0 = new Float64Array(n);
  const r1 = new Float64Array(n);
  hands.forEach((c, i) => {
    r0[i] = inp.ranges[0][c]!;
    r1[i] = inp.ranges[1][c]!;
  });
  const sum = (r: Float64Array) => r.reduce((x, y) => x + y, 0);
  if (sum(r0) <= 0 || sum(r1) <= 0) return null;

  // 패 강도 (쇼다운), 강도순 정렬
  const buf = new Int32Array(7);
  for (let k = 0; k < 5; k++) buf[2 + k] = inp.board[k]!;
  const score = new Float64Array(n);
  hands.forEach((c, i) => {
    buf[0] = COMBOS[c]![0];
    buf[1] = COMBOS[c]![1];
    score[i] = evaluateFast(buf, 7);
  });
  const order = Array.from({ length: n }, (_, i) => i).sort((x, y) => score[x]! - score[y]!);
  const card1 = new Int32Array(n);
  const card2 = new Int32Array(n);
  hands.forEach((c, i) => {
    card1[i] = COMBOS[c]![0];
    card2[i] = COMBOS[c]![1];
  });

  const { root, count } = build(inp, n);

  /** 상대 가중치 opp에 대해, 내 패마다 (나보다 약한 상대 합 − 강한 상대 합) — 카드 겹침 제외 */
  const cardAcc = new Float64Array(52);
  function showdownDiff(opp: Float64Array, out: Float64Array): void {
    // 아래쪽 누적 (나보다 약한 것)
    cardAcc.fill(0);
    let total = 0;
    let i = 0;
    while (i < n) {
      let j = i;
      while (j < n && score[order[j]!] === score[order[i]!]) j++;
      for (let k = i; k < j; k++) {
        const h = order[k]!;
        out[h] = total - cardAcc[card1[h]!]! - cardAcc[card2[h]!]!;
      }
      for (let k = i; k < j; k++) {
        const h = order[k]!;
        total += opp[h]!;
        cardAcc[card1[h]!]! += opp[h]!;
        cardAcc[card2[h]!]! += opp[h]!;
      }
      i = j;
    }
    // 위쪽 누적 (나보다 강한 것)
    cardAcc.fill(0);
    total = 0;
    i = n - 1;
    while (i >= 0) {
      let j = i;
      while (j >= 0 && score[order[j]!] === score[order[i]!]) j--;
      for (let k = i; k > j; k--) {
        const h = order[k]!;
        out[h]! -= total - cardAcc[card1[h]!]! - cardAcc[card2[h]!]!;
      }
      for (let k = i; k > j; k--) {
        const h = order[k]!;
        total += opp[h]!;
        cardAcc[card1[h]!]! += opp[h]!;
        cardAcc[card2[h]!]! += opp[h]!;
      }
      i = j;
    }
  }
  /** 상대 가중치 중 내 패와 카드가 겹치지 않는 합 */
  function notBlocked(opp: Float64Array, out: Float64Array): void {
    cardAcc.fill(0);
    let total = 0;
    for (let h = 0; h < n; h++) {
      total += opp[h]!;
      cardAcc[card1[h]!]! += opp[h]!;
      cardAcc[card2[h]!]! += opp[h]!;
    }
    for (let h = 0; h < n; h++) out[h] = total - cardAcc[card1[h]!]! - cardAcc[card2[h]!]! + opp[h]!;
  }

  let weight = 1;
  /** 반환: 탐색하는 사람(trav)의 패마다 반사실 가치 (리버 시작 대비 칩 손익 × 상대 도달 가중치) */
  function cfr(node: Node, trav: 0 | 1, reach: [Float64Array, Float64Array]): Float64Array {
    const opp = reach[1 - trav]!;
    const out = new Float64Array(n);
    if (node.type === 'fold') {
      notBlocked(opp, out);
      // 접은 사람은 리버 시작 때 낸 칩 + 리버에 낸 칩을 잃는다
      const loss = inp.potEach + node.bets[node.folder];
      const v = node.folder === trav ? -loss : loss;
      for (let h = 0; h < n; h++) out[h]! *= v;
      return out;
    }
    if (node.type === 'show') {
      showdownDiff(opp, out);
      // 쇼다운 때 두 사람의 베팅은 같다 (스택이 같으므로)
      const stake = inp.potEach + Math.min(node.bets[0], node.bets[1]);
      for (let h = 0; h < n; h++) out[h]! *= stake;
      return out;
    }
    const A = node.actions.length;
    const p = node.player;
    // 후회 맞추기 (CFR+: 후회는 0 아래로 내려가지 않는다)
    const strat = new Float64Array(n * A);
    for (let h = 0; h < n; h++) {
      let s = 0;
      for (let a = 0; a < A; a++) s += node.regret[h * A + a]!;
      for (let a = 0; a < A; a++) strat[h * A + a] = s > 0 ? node.regret[h * A + a]! / s : 1 / A;
    }
    if (p === trav) {
      const vals: Float64Array[] = [];
      for (let a = 0; a < A; a++) vals.push(cfr(node.children[a]!, trav, reach));
      for (let h = 0; h < n; h++) {
        let v = 0;
        for (let a = 0; a < A; a++) v += strat[h * A + a]! * vals[a]![h]!;
        out[h] = v;
        for (let a = 0; a < A; a++) {
          const i = h * A + a;
          node.regret[i] = Math.max(0, node.regret[i]! + vals[a]![h]! - v);
          node.avg[i]! += weight * reach[p]![h]! * strat[i]!;
        }
      }
      return out;
    }
    for (let a = 0; a < A; a++) {
      const nr = new Float64Array(n);
      for (let h = 0; h < n; h++) nr[h] = reach[p]![h]! * strat[h * A + a]!;
      const next: [Float64Array, Float64Array] = p === 0 ? [nr, reach[1]] : [reach[0], nr];
      const v = cfr(node.children[a]!, trav, next);
      for (let h = 0; h < n; h++) out[h]! += v[h]!;
    }
    return out;
  }

  const iters = inp.iterations ?? 300;
  for (let t = 1; t <= iters; t++) {
    weight = t; // 선형 가중 평균
    cfr(root, 0, [r0, r1]);
    cfr(root, 1, [r0, r1]);
  }

  // 이미 일어난 행동을 따라 지금 자리로
  let node = root;
  for (const step of inp.path) {
    if (node.type !== 'act') return null;
    const k = node.actions.findIndex((a) => a.kind === step.kind && (step.kind !== 'raise' || Math.abs(a.to - step.to) < 0.5));
    if (k < 0) return null;
    node = node.children[k]!;
  }
  if (node.type !== 'act') return null;
  const at = node;
  const A = at.actions.length;
  const index = new Int32Array(COMBOS.length).fill(-1);
  hands.forEach((c, i) => (index[c] = i));
  return {
    actions: at.actions,
    nodes: count,
    strategy(combo: number) {
      const h = index[combo]!;
      if (h < 0) return at.actions.map(() => 1 / A);
      let s = 0;
      for (let a = 0; a < A; a++) s += at.avg[h * A + a]!;
      return at.actions.map((_, a) => (s > 0 ? at.avg[h * A + a]! / s : 1 / A));
    },
  };
}
