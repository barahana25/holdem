import type { Card } from '../cards';
import { evaluateFast } from '../evaluator/fast';
import { ALL_STARTING_HANDS, startingHandKey } from '../startingHands';

// 학습한 헤즈업 AI(D-058)의 추상 게임. 학습기(scripts/cfr)와 실제 게임에서 쓰는 쪽(ai/cfr.ts)이 **같은 코드**를 써야
// 전략표의 키가 맞는다. 단위는 BB(빅 블라인드 = 1).
//
//  - 스택: 시작 유효 스택을 STACK_BUCKETS 중 가장 가까운 것으로 보고, 스택마다 따로 학습한다
//  - 카드: 프리플랍 169종, 플랍·턴·리버는 이길 확률(무작위 상대, 끝까지 깔았을 때)의 분위수 묶음
//  - 베팅: 폴드·체크/콜·½팟·1팟·올인 (레이즈 크기는 "콜한 뒤의 팟" 대비), 스트리트당 레이즈 수 상한
//  - 좌석: 0 = 버튼(스몰 블라인드, 프리플랍 먼저), 1 = 빅 블라인드(플랍부터 먼저)

export const STACK_BUCKETS = [8, 15, 25, 40, 70, 110] as const;

/** 유효 스택(BB)에 가장 가까운 학습 스택 (로그 척도) */
export function stackBucketIndex(effBB: number): number {
  let best = 0;
  let bestD = Infinity;
  STACK_BUCKETS.forEach((s, i) => {
    const d = Math.abs(Math.log(Math.max(effBB, 1) / s));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** 행동 기호: f 폴드, c 체크/콜, 1 ½팟, 2 1팟, a 올인 */
export type Code = 'f' | 'c' | '1' | '2' | 'a';
export const FRAC: Record<'1' | '2', number> = { '1': 0.5, '2': 1 };
/** 스트리트당 레이즈(베팅 포함) 수 상한. 올인은 상한과 무관하게 언제나 */
const RAISE_CAP = [3, 2, 2, 2] as const;

export interface AbsState {
  stack: number;
  contrib: [number, number];
  streetBet: [number, number];
  maxBet: number;
  /** 최소 레이즈 증가폭 */
  lastInc: number;
  /** 0 프리플랍 · 1 플랍 · 2 턴 · 3 리버 */
  street: number;
  toAct: 0 | 1;
  raises: number;
  acted: [boolean, boolean];
  history: string;
  /** 끝났으면 'fold' | 'showdown', 아니면 null */
  end: null | 'fold' | 'showdown';
  folder: 0 | 1 | null;
}

export function initialState(stack: number): AbsState {
  return {
    stack,
    contrib: [0.5, 1],
    streetBet: [0.5, 1],
    maxBet: 1,
    lastInc: 1,
    street: 0,
    toAct: 0,
    raises: 0,
    acted: [false, false],
    history: '',
    end: null,
    folder: null,
  };
}

const left = (s: AbsState, i: 0 | 1) => s.stack - s.contrib[i];

/** 레이즈 크기 기호의 목표 총액 (스트리트 베팅 기준) — 올인 이상이면 null */
export function raiseTarget(s: AbsState, code: '1' | '2'): number | null {
  const i = s.toAct;
  const toCall = s.maxBet - s.streetBet[i];
  const potAfterCall = s.contrib[0] + s.contrib[1] + toCall;
  const to = Math.max(s.maxBet + FRAC[code] * potAfterCall, s.maxBet + s.lastInc);
  return to >= s.streetBet[i] + left(s, i) - 1e-9 ? null : to;
}

/** 지금 둘 수 있는 추상 행동 (순서 고정 — 전략표의 확률 순서) */
export function legalCodes(s: AbsState): Code[] {
  const i = s.toAct;
  const o = (1 - i) as 0 | 1;
  const toCall = s.maxBet - s.streetBet[i];
  const out: Code[] = [];
  if (toCall > 1e-9) out.push('f');
  out.push('c');
  const canRaise = left(s, i) > toCall + 1e-9 && left(s, o) > 1e-9;
  if (canRaise) {
    if (s.raises < RAISE_CAP[s.street]!) {
      const sizes: ('1' | '2')[] = s.raises === 0 ? ['1', '2'] : ['2'];
      let prev = -1;
      for (const c of sizes) {
        const to = raiseTarget(s, c);
        if (to !== null && to > prev + 1e-9) {
          out.push(c);
          prev = to;
        }
      }
    }
    out.push('a');
  }
  return out;
}

function advance(s: AbsState): void {
  // 둘 중 하나가 올인이면 남은 보드는 그냥 깐다
  if (left(s, 0) < 1e-9 || left(s, 1) < 1e-9 || s.street === 3) {
    s.end = 'showdown';
    return;
  }
  s.street++;
  s.streetBet = [0, 0];
  s.maxBet = 0;
  s.lastInc = 1;
  s.raises = 0;
  s.acted = [false, false];
  s.toAct = 1;
  s.history += '/';
}

/** 추상 행동을 적용한 새 상태 */
export function applyCode(prev: AbsState, code: Code): AbsState {
  const s: AbsState = { ...prev, contrib: [prev.contrib[0], prev.contrib[1]], streetBet: [prev.streetBet[0], prev.streetBet[1]], acted: [prev.acted[0], prev.acted[1]] };
  const i = s.toAct;
  const o = (1 - i) as 0 | 1;
  s.history += code;
  if (code === 'f') {
    s.end = 'fold';
    s.folder = i;
    return s;
  }
  let to: number;
  if (code === 'c') to = Math.min(s.maxBet, s.streetBet[i] + left(s, i));
  else if (code === 'a') to = s.streetBet[i] + left(s, i);
  else to = raiseTarget(s, code) ?? s.streetBet[i] + left(s, i);
  const add = to - s.streetBet[i];
  s.contrib[i] += add;
  s.streetBet[i] = to;
  s.acted[i] = true;
  if (to > s.maxBet + 1e-9) {
    s.lastInc = Math.max(s.lastInc, to - s.maxBet);
    s.maxBet = to;
    s.raises++;
    s.acted[o] = false;
  }
  // 스택이 같으므로 "모자란 올인 콜"은 없다 — 둘 다 행동했고 베팅이 같으면 라운드 끝
  if (s.acted[0] && s.acted[1] && Math.abs(s.streetBet[0] - s.streetBet[1]) < 1e-9) advance(s);
  else s.toAct = o;
  return s;
}

/** 끝난 상태에서 좌석 p의 손익(BB). cmp = 좌석 0 기준 쇼다운 비교(1 이김, -1 짐, 0 비김) */
export function utility(s: AbsState, p: 0 | 1, cmp: number): number {
  const o = (1 - p) as 0 | 1;
  if (s.end === 'fold') return s.folder === p ? -s.contrib[p] : s.contrib[o];
  const r = p === 0 ? cmp : -cmp;
  // 스택이 같으므로 쇼다운 때 양쪽 납입액이 같다
  return r > 0 ? s.contrib[o] : r < 0 ? -s.contrib[p] : 0;
}

// ── 카드 묶기 ──

export const BUCKETS = 16;

export interface Thresholds {
  /** 스트리트(1 플랍, 2 턴, 3 리버)별 묶음 경계 (BUCKETS − 1개, 오름차순) */
  flop: number[];
  turn: number[];
  river: number[];
}

const PREFLOP_INDEX = new Map(ALL_STARTING_HANDS.map((k, i) => [k, i]));
export const preflopBucket = (a: Card, b: Card): number => PREFLOP_INDEX.get(startingHandKey(a, b))!;

/** 카드 조합으로 정한 시드의 작은 난수 (같은 카드면 학습·실전에서 같은 묶음이 나오도록) */
function cardSeed(hole: readonly Card[], board: readonly Card[]): number {
  const h = [...hole].sort((x, y) => x - y);
  const b = [...board].sort((x, y) => x - y);
  let x = 0x811c9dc5;
  for (const c of [...h, 99, ...b]) x = Math.imul(x ^ c, 0x01000193) >>> 0;
  return x;
}
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const EHS_SAMPLES = 200;
const buf = new Int32Array(7);

/**
 * 이길 확률(비기면 절반): 무작위 상대 패에 대해, 남은 보드를 끝까지 깔았을 때.
 * 리버는 상대 패 990가지를 모두 세고, 플랍·턴은 카드로 시드를 정한 표본 EHS_SAMPLES개.
 */
export function handStrength(hole: readonly Card[], board: readonly Card[]): number {
  const used = new Uint8Array(52);
  for (const c of hole) used[c] = 1;
  for (const c of board) used[c] = 1;
  const rest: number[] = [];
  for (let c = 0; c < 52; c++) if (!used[c]) rest.push(c);
  if (board.length === 5) {
    for (let k = 0; k < 5; k++) buf[2 + k] = board[k]!;
    buf[0] = hole[0]!;
    buf[1] = hole[1]!;
    const me = evaluateFast(buf, 7);
    let score = 0;
    let n = 0;
    for (let x = 0; x < rest.length; x++)
      for (let y = x + 1; y < rest.length; y++) {
        buf[0] = rest[x]!;
        buf[1] = rest[y]!;
        const op = evaluateFast(buf, 7);
        score += me > op ? 1 : me === op ? 0.5 : 0;
        n++;
      }
    return score / n;
  }
  const rnd = mulberry(cardSeed(hole, board));
  const need = 2 + (5 - board.length);
  const mine = new Int32Array(7);
  const theirs = new Int32Array(7);
  let score = 0;
  for (let t = 0; t < EHS_SAMPLES; t++) {
    // rest 앞쪽 need장을 부분 셔플로 뽑는다
    for (let k = 0; k < need; k++) {
      const j = k + Math.floor(rnd() * (rest.length - k));
      const tmp = rest[k]!;
      rest[k] = rest[j]!;
      rest[j] = tmp;
    }
    let n = 0;
    for (const c of board) {
      mine[n] = c;
      theirs[n] = c;
      n++;
    }
    for (let k = 2; k < need; k++) {
      mine[n] = rest[k]!;
      theirs[n] = rest[k]!;
      n++;
    }
    mine[5] = hole[0]!;
    mine[6] = hole[1]!;
    theirs[5] = rest[0]!;
    theirs[6] = rest[1]!;
    const a = evaluateFast(mine, 7);
    const b = evaluateFast(theirs, 7);
    score += a > b ? 1 : a === b ? 0.5 : 0;
  }
  return score / EHS_SAMPLES;
}

/** 스트리트(1~3)의 묶음 번호 0..BUCKETS-1 */
export function postflopBucket(strength: number, thr: readonly number[]): number {
  let b = 0;
  while (b < thr.length && strength > thr[b]!) b++;
  return b;
}

export function cardBucket(hole: readonly Card[], board: readonly Card[], thr: Thresholds): number {
  if (board.length === 0) return preflopBucket(hole[0]!, hole[1]!);
  const t = board.length === 3 ? thr.flop : board.length === 4 ? thr.turn : thr.river;
  return postflopBucket(handStrength(hole, board), t);
}

/** 전략표 키: 좌석·스트리트·카드 묶음·지금까지의 추상 행동 */
export const infoKey = (s: AbsState, bucket: number): string => `${s.toAct}${s.street}${bucket.toString(36)}:${s.history}`;

/** 전략표 값(확률 0~255를 두 자리 16진수로 이어 붙인 문자열) → 숫자 배열 */
export function decodeProbs(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}
