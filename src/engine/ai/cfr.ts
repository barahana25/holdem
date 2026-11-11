import type { Action, LoggedAction, PlayerView, Seat, Street } from '../game';
import { type AbsState, applyCode, cardBucket, type Code, FRAC, handStrength, infoKey, initialState, legalCodes, STACK_BUCKETS, stackBucketIndex, type Thresholds } from '../cfr/abstraction';
import { createRng, deriveSeed, type Rng } from '../rng';
import { potOdds } from './math';
import { createCalcAI } from './strategy';
import type { AIPlayer, Candidate, Decision } from './types';

// "최강" 난이도 (D-058): 이 앱의 추상 게임에서 MCCFR로 미리 학습한 헤즈업 전략표대로 둔다.
//  ① 실제 행동 기록 → 추상 행동(½팟·1팟·올인 중 가장 가까운 크기)으로 번역
//  ② 지금 카드의 묶음 + 추상 기록으로 전략표를 찾아 확률대로 고른다
//  ③ 고른 추상 행동을 실제 금액으로 되돌린다
// 번역이 어긋나거나(추상 게임에 없는 흐름) 표에 없는 상황이면 기존 어려움 AI가 대신 둔다.

/** 파일 형식: 스택별 { 키: 확률(0~255)을 두 자리 16진수로 이어 붙인 문자열 } */
export interface CfrStrategyFile {
  v: 1;
  stacks: number[];
  thr: Thresholds;
  tables: Record<string, string>[];
}

export interface CfrStrategy {
  thr: Thresholds;
  tables: Map<string, string>[];
}

export function parseStrategy(file: CfrStrategyFile): CfrStrategy {
  if (file.v !== 1 || file.stacks.join() !== STACK_BUCKETS.join()) throw new Error('전략표 형식이 맞지 않습니다');
  return { thr: file.thr, tables: file.tables.map((t) => new Map(Object.entries(t))) };
}

let loaded: CfrStrategy | null = null;
/** 전략표를 등록한다 (브라우저는 fetch, Node는 파일에서 읽어 넘긴다 — 엔진은 입출력을 모른다) */
export function setCfrStrategy(s: CfrStrategy | null): void {
  loaded = s;
}
export const cfrStrategyLoaded = () => loaded !== null;

const STREET_NO: Record<Street, number> = { preflop: 0, flop: 1, turn: 2, river: 3, showdown: 4 } as Record<Street, number>;

function decodeProbs(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

/** 실제 베팅 크기(콜한 뒤의 팟 대비 비율)를 추상 행동 중 가장 가까운 것으로 (로그 척도) */
function nearestRaise(s: AbsState, codes: Code[], frac: number): Code {
  const raiseCodes = codes.filter((c) => c === '1' || c === '2' || c === 'a');
  if (!raiseCodes.length) return 'c';
  const i = s.toAct;
  const toCall = s.maxBet - s.streetBet[i];
  const potAfterCall = s.contrib[0] + s.contrib[1] + toCall;
  const allinTo = s.streetBet[i] + (s.stack - s.contrib[i]);
  const fracOf = (c: Code) => (c === 'a' ? (allinTo - s.maxBet) / potAfterCall : FRAC[c as '1' | '2']);
  let best = raiseCodes[0]!;
  let bestD = Infinity;
  for (const c of raiseCodes) {
    const d = Math.abs(Math.log(Math.max(frac, 0.01) / Math.max(fracOf(c), 0.01)));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** 실제 기록을 추상 상태로 다시 둔다. 흐름이 어긋나면 null */
export function replayAbstract(view: PlayerView, stackBB: number): AbsState | null {
  const dealer = view.dealer;
  const pos = (seat: Seat) => (seat === dealer ? 0 : 1);
  const bb = view.bb;
  let s = initialState(stackBB);
  // 실제 칩 기준의 이번 스트리트 베팅 (번역에 필요한 팟 크기)
  let bets = [0, 0];
  bets[dealer] = view.sb;
  bets[1 - dealer] = bb;
  let maxBet = bb;
  let street: Street = 'preflop';
  for (const a of view.log as readonly LoggedAction[]) {
    if (a.street !== street) {
      street = a.street;
      bets = [0, 0];
      maxBet = 0;
    }
    if (s.end || s.street !== STREET_NO[a.street] || s.toAct !== pos(a.seat)) return null;
    const codes = legalCodes(s);
    let code: Code;
    if (a.kind === 'fold') code = 'f';
    else if (a.kind === 'check' || a.kind === 'call') code = 'c';
    else if (a.allIn) code = codes.includes('a') ? 'a' : 'c';
    else {
      const potBefore = a.potAfter - a.amount;
      const toCall = maxBet - bets[a.seat]!;
      const frac = (a.to - maxBet) / Math.max(potBefore + toCall, 1e-9);
      code = nearestRaise(s, codes, frac);
    }
    if (!codes.includes(code)) return null;
    s = applyCode(s, code);
    bets[a.seat] = a.to;
    maxBet = Math.max(maxBet, a.to);
  }
  if (s.end || s.street !== STREET_NO[view.street] || s.toAct !== pos(view.seat)) return null;
  return s;
}

/** 이번 핸드 시작 때의 유효 스택 (BB) */
export function effectiveStackBB(view: PlayerView): number {
  const start = [0, 1].map((seat) => {
    const blind = seat === view.dealer ? view.sb : view.bb;
    const put = view.log.filter((a) => a.seat === seat).reduce((x, a) => x + a.amount, 0);
    return view.stacks[seat]! + blind + put;
  });
  return Math.min(start[0]!, start[1]!) / view.bb;
}

/** 추상 행동 → 실제 행동 (실제로 불가능하면 가장 가까운 합법 행동) */
export function abstractToAction(code: Code, view: PlayerView): { action: Action; label: string } {
  const legal = view.legal!;
  const won = (x: number) => Math.round(x).toLocaleString('ko-KR');
  const passive = (): { action: Action; label: string } => (legal.canCheck ? { action: { type: 'check' }, label: '체크' } : { action: { type: 'call' }, label: `콜 ${won(legal.callAmount)}` });
  if (code === 'f') return legal.canFold ? { action: { type: 'fold' }, label: '폴드' } : passive();
  if (code === 'c') return passive();
  if (!legal.canRaise) return passive();
  const maxTo = legal.maxRaiseTo!;
  if (code === 'a') return { action: { type: 'allin' }, label: `올인 ${won(maxTo)}` };
  const pot = view.pot + view.bets[0] + view.bets[1];
  const maxBet = Math.max(view.bets[0], view.bets[1]);
  const potAfterCall = pot + legal.callAmount;
  const unit = view.sb > 0 ? view.sb : 1;
  let to = Math.round((maxBet + FRAC[code] * potAfterCall) / unit) * unit;
  to = Math.max(to, legal.minRaiseTo!);
  if (to >= maxTo) return { action: { type: 'allin' }, label: `올인 ${won(maxTo)}` };
  return { action: { type: 'raise', to }, label: `${legal.isBet ? '베팅' : '레이즈'} ${won(to)}` };
}

export interface CfrStats {
  decisions: number;
  fromTable: number;
  fallback: number;
}

/** 학습한 전략표 AI. 표가 없거나 맞지 않는 상황은 어려움 AI가 대신 둔다 */
export function createCfrAI(seed: string, strategy: CfrStrategy | null = loaded): AIPlayer & { stats: CfrStats } {
  const rng: Rng = createRng(deriveSeed(seed, 'cfr'));
  const backup = createCalcAI('hard', deriveSeed(seed, 'cfr-backup'));
  const stats: CfrStats = { decisions: 0, fromTable: 0, fallback: 0 };

  function fallback(view: PlayerView, why: string): Decision {
    stats.fallback++;
    const d = backup.decide(view);
    return { action: d.action, rationale: { ...d.rationale, difficulty: 'master', note: `${why} → 계산으로 판단` } };
  }

  function decide(view: PlayerView): Decision {
    stats.decisions++;
    if (!strategy) return fallback(view, '학습 전략 없음');
    const eff = effectiveStackBB(view);
    const si = stackBucketIndex(eff);
    const s = replayAbstract(view, STACK_BUCKETS[si]!);
    if (!s) return fallback(view, '학습한 흐름에 없는 상황');
    const bucket = cardBucket(view.hole, view.board, strategy.thr);
    const hex = strategy.tables[si]!.get(infoKey(s, bucket));
    const codes = legalCodes(s);
    if (!hex || hex.length !== codes.length * 2) return fallback(view, '학습 전략에 없는 상황');
    const raw = decodeProbs(hex);
    const legal = view.legal!;
    // 실제로 둘 수 없는 행동(예: 실제로는 레이즈 불가)은 빼고 다시 나눈다
    const usable = codes.map((c, i) => ((c === '1' || c === '2' || c === 'a') && !legal.canRaise ? 0 : c === 'f' && !legal.canFold ? 0 : raw[i]!));
    const total = usable.reduce((a, b) => a + b, 0);
    if (total <= 0) return fallback(view, '학습 전략에 없는 상황');
    let r = rng.next() * total;
    let pick = codes.length - 1;
    for (let i = 0; i < codes.length; i++) {
      r -= usable[i]!;
      if (r < 0) {
        pick = i;
        break;
      }
    }
    stats.fromTable++;
    const chosen = abstractToAction(codes[pick]!, view);
    const pot = view.pot + view.bets[0] + view.bets[1];
    const candidates: Candidate[] = codes.map((c, i) => ({ ...abstractToAction(c, view), ev: Number.NaN, prob: usable[i]! / total }));
    const equity = handStrength(view.hole, view.board);
    return {
      action: chosen.action,
      rationale: {
        difficulty: 'master',
        street: view.street,
        equity,
        rawEquity: equity,
        samples: 0,
        opponentModel: 'random',
        rangeTop: null,
        potOdds: potOdds(pot, legal.callAmount),
        callAmount: legal.callAmount,
        pot,
        foldTendency: 0,
        candidates,
        chosen: chosen.label,
        flags: { bluff: false, slowplay: false },
        note: '학습한 전략',
      },
    };
  }

  return { difficulty: 'master', decide, observe: (log, seat) => backup.observe(log, seat), stats };
}
