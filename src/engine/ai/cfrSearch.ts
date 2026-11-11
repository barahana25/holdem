import type { Card } from '../cards';
import { cardBucket, type Code, decodeProbs, infoKey, legalCodes } from '../cfr/abstraction';
import { COMBOS, comboId, type RiverAction, solveRiver } from '../cfr/river';
import type { Action, PlayerView } from '../game';
import type { AbsStep, CfrStrategy } from './cfr';

// 리버 실시간 풀이 연결 (D-059)
//  ① 리버 전까지의 행동마다 "각 패 조합이 그 행동을 할 확률"을 학습한 전략표에서 찾아 곱한다 → 두 사람의 패 분포
//  ② 실제 칩 크기의 리버 트리를 그 분포로 풀고(river.ts), 지금 자리에서 내 실제 패의 전략대로 고른다

/** 분포에 섞는 바닥값 — 전략표가 0이라 한 패를 아예 지워 버리면 실제와 다른 상황에서 풀이가 깨진다 */
const FLOOR = 0.01;

/** 리버 시작 시점의 두 사람 패 분포 (좌석 순서: 0 = 버튼) */
export function riverRanges(board: readonly Card[], strategy: CfrStrategy, si: number, steps: readonly AbsStep[]): [Float64Array, Float64Array] {
  const ranges: [Float64Array, Float64Array] = [new Float64Array(1326), new Float64Array(1326)];
  const live: number[] = [];
  COMBOS.forEach(([a, b], c) => {
    if (board.includes(a) || board.includes(b)) return;
    ranges[0][c] = 1;
    ranges[1][c] = 1;
    live.push(c);
  });
  const table = strategy.tables[si]!;
  // 스트리트별 카드 묶음은 조합마다 한 번만
  const bucketCache = [new Int32Array(1326).fill(-1), new Int32Array(1326).fill(-1), new Int32Array(1326).fill(-1)];
  const boardOf = [0, 3, 4];
  for (const { state, code } of steps) {
    if (state.street >= 3) break;
    const codes = legalCodes(state);
    const k = codes.indexOf(code as Code);
    const pos = state.toAct;
    const r = ranges[pos];
    const cache = bucketCache[state.street]!;
    const b = board.slice(0, boardOf[state.street]);
    for (const c of live) {
      if (r[c] === 0) continue;
      let bucket = cache[c]!;
      if (bucket < 0) {
        bucket = cardBucket(COMBOS[c]!, b, strategy.thr);
        cache[c] = bucket;
      }
      const hex = table.get(infoKey(state, bucket));
      let p = 1 / codes.length;
      if (hex && hex.length === codes.length * 2) {
        const probs = decodeProbs(hex);
        const sum = probs.reduce((x, y) => x + y, 0);
        if (sum > 0) p = probs[k]! / sum;
      }
      r[c]! *= FLOOR + (1 - FLOOR) * p;
    }
  }
  return ranges;
}

export interface SearchResult {
  options: { action: Action; label: string }[];
  probs: number[];
  nodes: number;
}

/** 리버에서 실제 칩 크기로 풀어 지금 둘 행동의 확률. 풀 수 없으면 null */
export function riverSearch(view: PlayerView, strategy: CfrStrategy, si: number, steps: readonly AbsStep[], iterations = 200): SearchResult | null {
  if (view.street !== 'river' || view.board.length !== 5 || !view.legal) return null;
  const dealer = view.dealer;
  // 리버 시작 때 낸 칩과 남은 스택
  const before = [0, 1].map((seat) => (seat === dealer ? view.sb : view.bb) + view.log.filter((a) => a.seat === seat && a.street !== 'river').reduce((x, a) => x + a.amount, 0));
  const start = [0, 1].map((seat) => view.stacks[seat]! + before[seat]! + view.log.filter((a) => a.seat === seat && a.street === 'river').reduce((x, a) => x + a.amount, 0));
  if (Math.abs(before[0]! - before[1]!) > 0.5) return null;
  const potEach = before[0]!;
  const stack = Math.min(start[0]!, start[1]!) - potEach;
  if (stack <= 0) return null;
  const ranges = riverRanges(view.board, strategy, si, steps);
  // 리버에서 이미 일어난 행동 (먼저 두는 사람 = 빅 블라인드 = 위치 1)
  const path: RiverAction[] = view.log
    .filter((a) => a.street === 'river')
    .map((a) => ({ kind: a.kind === 'fold' ? 'fold' : a.kind === 'bet' || a.kind === 'raise' ? 'raise' : 'call', to: a.to }));
  const me = comboId(view.hole[0]!, view.hole[1]!);
  const res = solveRiver({ board: view.board, potEach, stack, bb: view.bb, first: 1, ranges: [ranges[0], ranges[1]], path, iterations, keep: me });
  if (!res) return null;
  const legal = view.legal;
  const won = (x: number) => Math.round(x).toLocaleString('ko-KR');
  const options = res.actions.map((a): { action: Action; label: string } => {
    if (a.kind === 'fold') return legal.canFold ? { action: { type: 'fold' }, label: '폴드' } : { action: { type: 'check' }, label: '체크' };
    if (a.kind === 'call') return legal.canCheck ? { action: { type: 'check' }, label: '체크' } : { action: { type: 'call' }, label: `콜 ${won(legal.callAmount)}` };
    if (!legal.canRaise) return legal.canCheck ? { action: { type: 'check' }, label: '체크' } : { action: { type: 'call' }, label: `콜 ${won(legal.callAmount)}` };
    const to = Math.max(a.to, legal.minRaiseTo!);
    if (to >= legal.maxRaiseTo!) return { action: { type: 'allin' }, label: `올인 ${won(legal.maxRaiseTo!)}` };
    return { action: { type: 'raise', to }, label: `${legal.isBet ? '베팅' : '레이즈'} ${won(to)}` };
  });
  return { options, probs: res.strategy(me), nodes: res.nodes };
}
