import type { Card } from '../cards';
import { shuffledDeck } from '../deck';
import { bestFive, evaluate } from '../evaluator';
import { blindsFor } from '../game';
import { createRng, deriveSeed } from '../rng';
import type { Action, ActionKind, MatchConfig, MEvent, MHandResult, MHandState, MLegal, MMatchState, MPot, MPotAward, MShowHand, MStepResult, MView, Street } from './types';

// 다인원 게임 엔진 (D-037): 1대1 엔진과 같은 원칙 — 불변 상태 + 순수 함수 + 이벤트.
//  - 포지션: 3명 이상이면 버튼 왼쪽이 SB, 그 다음이 BB, 프리플랍은 BB 다음(UTG)부터.
//    2명이면 헤즈업 규칙: 버튼이 SB이고 프리플랍 먼저, 플랍 이후는 나중.
//  - 사이드 팟: 핸드 동안 낸 총액(contributed)으로 쇼다운 때 계산한다.
//  - 홀수 칩: 버튼 왼쪽에 가장 가까운 승자부터 (헤즈업이면 BB, 1대1 엔진의 D-010과 같음)

export interface MMatchOptions {
  stacks?: number[];
  firstButton?: number;
  deckFor?: (handNo: number) => Card[];
}

export function createMultiMatch(config: MatchConfig, seed: string, n: number, opts: MMatchOptions = {}): MMatchState {
  if (n < 2 || n > 10) throw new Error('2~10명만 가능하다');
  return {
    config,
    seed,
    n,
    handNo: 0,
    button: -1,
    stacks: opts.stacks ? opts.stacks.slice() : Array(n).fill(config.startingStack),
    out: Array(n).fill(false),
    left: Array(n).fill(false),
    rebuysUsed: Array(n).fill(0),
    declined: Array(n).fill(false),
    hand: null,
    winner: null,
    deckFor: opts.deckFor,
    firstButton: opts.firstButton,
  };
}

/** 게임에 남은 칩 총량 (나간 사람 칩 제외). 매치 내내 일정해야 한다 */
export function multiTotalChips(m: MMatchState): number {
  const h = m.hand;
  const live = (s: number) => !m.left[s];
  if (!h || h.result) return m.stacks.reduce((a, x, s) => a + (live(s) ? x : 0), 0);
  // 나간 사람이 이미 낸 칩은 팟에 남아 게임에 포함된다
  return h.stacks.reduce((a, x, s) => a + (live(s) ? x : 0), 0) + h.bets.reduce((a, b) => a + b, 0) + h.pot;
}

const active = (m: MMatchState, s: number) => !m.out[s] && !m.left[s] && m.stacks[s]! > 0;

/** from 다음 좌석부터 시계 방향으로 조건을 만족하는 첫 좌석 */
function nextSeat(n: number, from: number, ok: (s: number) => boolean): number | null {
  for (let k = 1; k <= n; k++) {
    const s = (from + k) % n;
    if (ok(s)) return s;
  }
  return null;
}

function cloneHand(h: MHandState): MHandState {
  return {
    ...h,
    burned: h.burned.slice(),
    board: h.board.slice(),
    board2: h.board2 ? h.board2.slice() : null,
    inHand: h.inHand.slice(),
    hole: h.hole.map((x) => x.slice()),
    stacksStart: h.stacksStart.slice(),
    stacks: h.stacks.slice(),
    bets: h.bets.slice(),
    contributed: h.contributed.slice(),
    folded: h.folded.slice(),
    acted: h.acted.slice(),
    log: h.log.slice(),
  };
}

const live = (h: MHandState, s: number) => h.inHand[s]! && !h.folded[s]!;
const liveSeats = (h: MHandState) => h.inHand.map((_, s) => s).filter((s) => live(h, s));
export const multiCurrentBet = (h: MHandState) => Math.max(...h.bets);

function putChips(h: MHandState, s: number, amount: number): void {
  h.stacks[s]! -= amount;
  h.bets[s]! += amount;
  h.contributed[s]! += amount;
}

const draw = (h: MHandState): Card => h.deck[h.deckPos++]!;

/** s 말고 다른 살아 있는 사람 중 칩이 남은 사람이 있는가 (응수할 사람이 있는가) */
const someoneElseCanAct = (h: MHandState, s: number) => liveSeats(h).some((x) => x !== s && h.stacks[x]! > 0);

export function multiNeedsToAct(h: MHandState, s: number): boolean {
  if (!live(h, s) || h.stacks[s] === 0) return false;
  if (h.bets[s]! < multiCurrentBet(h)) return true;
  return !h.acted[s] && someoneElseCanAct(h, s);
}

function firstToAct(h: MHandState): number | null {
  const heads = h.inHand.filter(Boolean).length === 2;
  // 프리플랍: 헤즈업이면 버튼(SB), 아니면 BB 다음. 이후: 버튼 다음 첫 사람
  const start = h.street === 'preflop' ? (heads ? (h.button + h.n - 1) % h.n : h.bbSeat) : h.button;
  return nextSeat(h.n, start, (s) => multiNeedsToAct(h, s));
}

const nextToAct = (h: MHandState, after: number) => nextSeat(h.n, after, (s) => multiNeedsToAct(h, s));

export function getMultiLegal(h: MHandState): MLegal {
  const s = h.toAct;
  if (s === null) throw new Error('지금은 행동할 차례인 플레이어가 없다');
  const bet = multiCurrentBet(h);
  const toCall = bet - h.bets[s]!;
  const maxTo = h.bets[s]! + h.stacks[s]!;
  const canRaise = !h.acted[s] && someoneElseCanAct(h, s) && maxTo > bet;
  return {
    seat: s,
    canFold: toCall > 0,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount: Math.min(toCall, h.stacks[s]!),
    canRaise,
    minRaiseTo: canRaise ? Math.min(bet + h.lastRaiseSize, maxTo) : null,
    maxRaiseTo: canRaise ? maxTo : null,
    isBet: bet === 0,
    canAllIn: canRaise || (toCall > 0 && toCall >= h.stacks[s]!),
  };
}

export function startMultiHand(match: MMatchState): MStepResult {
  if (match.winner !== null) throw new Error('이미 끝난 매치다');
  if (match.hand && !match.hand.result) throw new Error('진행 중인 핸드가 있다');
  const n = match.n;
  const players = Array.from({ length: n }, (_, s) => s).filter((s) => active(match, s));
  if (players.length < 2) throw new Error('2명 이상이 있어야 한다');

  const handNo = match.handNo + 1;
  const ok = (s: number) => active(match, s);
  let button: number;
  if (match.button < 0) {
    const first = match.firstButton ?? players[createRng(deriveSeed(match.seed, 'button')).int(players.length)]!;
    button = ok(first) ? first : nextSeat(n, first, ok)!;
  } else button = nextSeat(n, match.button, ok)!;
  const heads = players.length === 2;
  const sbSeat = heads ? button : nextSeat(n, button, ok)!;
  const bbSeat = nextSeat(n, sbSeat, ok)!;

  const { sb, bb, level } = blindsFor(match.config, handNo);
  const seed = deriveSeed(match.seed, 'deck', handNo);
  const deck = match.deckFor ? match.deckFor(handNo).slice() : shuffledDeck(createRng(seed));
  const inHand = Array.from({ length: n }, (_, s) => ok(s));
  const z = () => Array(n).fill(0) as number[];

  const h: MHandState = {
    handNo, seed, level, sb, bb, n, button, sbSeat, bbSeat,
    street: 'preflop',
    deck, deckPos: 0, burned: [], board: [], board2: null, runItTwice: !!match.config.runItTwice,
    inHand,
    hole: Array.from({ length: n }, () => [] as Card[]),
    stacksStart: match.stacks.slice(),
    stacks: match.stacks.slice(),
    bets: z(),
    contributed: z(),
    folded: Array(n).fill(false),
    acted: Array(n).fill(false),
    pot: 0,
    toAct: null,
    lastRaiseSize: bb,
    log: [],
    result: null,
  };
  const events: MEvent[] = [{ t: 'handStart', handNo, button, sb, bb, level, stacks: h.stacks.slice(), inHand: inHand.slice() }];

  for (const [seat, kind, size] of [[sbSeat, 'sb', sb], [bbSeat, 'bb', bb]] as const) {
    const amount = Math.min(size, h.stacks[seat]!);
    putChips(h, seat, amount);
    events.push({ t: 'blind', seat, kind, amount, allIn: h.stacks[seat] === 0 });
  }

  // 버튼 왼쪽부터 한 장씩 두 바퀴 (헤즈업이면 BB부터 — 1대1 엔진과 같다)
  const order: number[] = [];
  for (let s = nextSeat(n, button, ok)!; order.length < players.length; s = nextSeat(n, s, ok)!) order.push(s);
  for (const index of [0, 1] as const)
    for (const seat of order) {
      const card = draw(h);
      h.hole[seat]!.push(card);
      events.push({ t: 'hole', seat, card, index });
    }

  h.toAct = firstToAct(h);
  if (h.toAct === null) endStreet(h, events);
  return finish({ ...match, handNo, button, hand: h }, h, events);
}

export function applyMultiAction(match: MMatchState, seat: number, action: Action): MStepResult {
  const prev = match.hand;
  if (!prev || prev.result) throw new Error('진행 중인 핸드가 없다');
  if (prev.toAct !== seat) throw new Error(`좌석 ${seat}의 차례가 아니다`);
  const legal = getMultiLegal(prev);
  const h = cloneHand(prev);
  const events: MEvent[] = [];
  const bet = multiCurrentBet(h);

  const log = (kind: ActionKind, amount: number) => {
    const entry = {
      seat, street: h.street, kind, amount,
      to: h.bets[seat]!,
      allIn: kind !== 'fold' && h.stacks[seat] === 0,
      potAfter: h.pot + h.bets.reduce((a, b) => a + b, 0),
    };
    h.log.push(entry);
    events.push({ t: 'action', ...entry });
  };

  let a = action;
  if (a.type === 'allin') {
    if (!legal.canAllIn) throw new Error('지금은 올인할 수 없다');
    a = legal.canRaise ? { type: 'raise', to: legal.maxRaiseTo! } : { type: 'call' };
  }

  switch (a.type) {
    case 'fold':
      if (!legal.canFold) throw new Error('체크할 수 있을 때는 폴드하지 않는다');
      h.folded[seat] = true;
      log('fold', 0);
      break;
    case 'check':
      if (!legal.canCheck) throw new Error('베팅이 있어 체크할 수 없다');
      h.acted[seat] = true;
      log('check', 0);
      break;
    case 'call':
      if (!legal.canCall) throw new Error('콜할 베팅이 없다');
      putChips(h, seat, legal.callAmount);
      h.acted[seat] = true;
      log('call', legal.callAmount);
      break;
    case 'raise': {
      if (!legal.canRaise) throw new Error('지금은 레이즈할 수 없다');
      const to = a.to;
      const maxTo = legal.maxRaiseTo!;
      if (!Number.isInteger(to) || to > maxTo) throw new Error(`레이즈 금액 오류: ${to} (최대 ${maxTo})`);
      if (to < bet + h.lastRaiseSize && to !== maxTo) throw new Error(`최소 레이즈는 ${legal.minRaiseTo}까지다 (요청 ${to})`);
      const raiseSize = to - bet;
      putChips(h, seat, to - h.bets[seat]!);
      if (raiseSize >= h.lastRaiseSize) {
        // 완전 레이즈: 다른 사람들에게 다시 레이즈할 기회가 생긴다
        h.lastRaiseSize = raiseSize;
        for (let s = 0; s < h.n; s++) if (s !== seat) h.acted[s] = false;
      }
      h.acted[seat] = true;
      log(bet === 0 ? 'bet' : 'raise', to - prev.bets[seat]!);
      break;
    }
  }
  progress(h, events, seat);
  return finish(match, h, events);
}

/** 행동·퇴장 뒤 다음 상태로: 한 명만 남으면 끝, 아니면 다음 차례 또는 스트리트 종료 */
function progress(h: MHandState, events: MEvent[], after: number): void {
  if (liveSeats(h).length === 1) {
    h.toAct = null;
    endByFold(h, events);
    return;
  }
  h.toAct = nextToAct(h, after);
  if (h.toAct === null) endStreet(h, events);
}

/**
 * 플레이어가 방을 나간다. 진행 중인 핸드에 남아 있으면 즉시 폴드 처리한다.
 * (차례가 아닐 때의 폴드는 실제 규칙에는 없지만, 나간 사람을 기다릴 수 없으므로 허용한다)
 */
export function leaveMulti(match: MMatchState, seat: number): MStepResult {
  if (match.left[seat]) return { state: match, events: [] };
  const left = match.left.slice();
  left[seat] = true;
  let m: MMatchState = { ...match, left };
  const events: MEvent[] = [];
  const h0 = m.hand;
  if (h0 && !h0.result && live(h0, seat)) {
    if (h0.toAct === seat && getMultiLegal(h0).canFold) {
      const r = applyMultiAction(m, seat, { type: 'fold' });
      m = r.state;
      events.push(...r.events);
    } else {
      const h = cloneHand(h0);
      h.folded[seat] = true;
      const entry = { seat, street: h.street, kind: 'fold' as const, amount: 0, to: h.bets[seat]!, allIn: false, potAfter: h.pot + h.bets.reduce((a, b) => a + b, 0) };
      h.log.push(entry);
      events.push({ t: 'action', ...entry });
      if (h.toAct === seat) progress(h, events, seat);
      else if (liveSeats(h).length === 1) progress(h, events, seat);
      else if (h.toAct !== null && !multiNeedsToAct(h, h.toAct)) progress(h, events, h.toAct);
      m = finish(m, h, events).state;
    }
  }
  events.push({ t: 'playerOut', seat, reason: 'left' });
  if (m.winner === null && (!m.hand || m.hand.result)) m = settle(m, events);
  return { state: m, events };
}

// ── 다시 사기·캐시 게임 (D-042) ──

/** 한 사람이 다시 살 수 있는 최대 횟수 */
export function rebuyAllowance(config: MatchConfig): number {
  return config.mode === 'cash' ? Number.POSITIVE_INFINITY : (config.rebuys ?? 0);
}

/** 지금 다시 살 수 있는가 (탈락했고, 나가지 않았고, 거절하지 않았고, 횟수가 남았다) */
export function canRebuy(match: MMatchState, seat: number): boolean {
  return !!match.out[seat] && !match.left[seat] && !match.declined[seat] && match.rebuysUsed[seat]! < rebuyAllowance(match.config);
}

/** 매치 종료 판정: 활동 중인 사람이 한 명뿐이고 다시 살 수 있는 사람도 없으면 그 사람이 우승 */
function settle(match: MMatchState, events: MEvent[]): MMatchState {
  if (match.winner !== null) return match;
  const remaining = match.stacks.map((_, s) => s).filter((s) => active(match, s));
  if (remaining.length !== 1) return match;
  if (match.stacks.some((_, s) => canRebuy(match, s))) return match;
  events.push({ t: 'matchEnd', winner: remaining[0]! });
  return { ...match, winner: remaining[0]! };
}

/** 탈락한 사람이 시작 칩으로 다시 들어온다. 핸드 중이어도 된다(탈락자는 그 핸드에 없다) — 다음 핸드부터 참가 */
export function rebuyMulti(match: MMatchState, seat: number): MStepResult {
  if (match.winner !== null) throw new Error('이미 끝난 매치다');
  if (!canRebuy(match, seat)) throw new Error('다시 살 수 없다');
  const amount = match.config.startingStack;
  const stacks = match.stacks.slice();
  stacks[seat] = amount;
  const out = match.out.slice();
  out[seat] = false;
  const rebuysUsed = match.rebuysUsed.slice();
  rebuysUsed[seat]!++;
  let hand = match.hand;
  if (hand && !hand.result) {
    // 진행 중인 핸드의 스택 배열에도 반영한다 (끝나면 finish가 이 배열을 복사한다)
    hand = cloneHand(hand);
    hand.stacks[seat] = amount;
  }
  return { state: { ...match, stacks, out, rebuysUsed, hand }, events: [{ t: 'rebuy', seat, amount, stacks: (hand && !hand.result ? hand.stacks : stacks).slice() }] };
}

/** 다시 사기를 거절한다 (탈락 확정). 그 결과 한 명만 남으면 매치가 끝난다 */
export function declineRebuy(match: MMatchState, seat: number): MStepResult {
  if (!match.out[seat] || match.declined[seat]) return { state: match, events: [] };
  const declined = match.declined.slice();
  declined[seat] = true;
  const events: MEvent[] = [];
  let m: MMatchState = { ...match, declined };
  if (!m.hand || m.hand.result) m = settle(m, events);
  return { state: m, events };
}

/** 캐시 게임을 방장이 끝낸다: 남은 칩이 가장 많은 사람이 1등 (같으면 앞 좌석) */
export function endMultiMatch(match: MMatchState): MStepResult {
  if (match.winner !== null) return { state: match, events: [] };
  if (match.hand && !match.hand.result) throw new Error('핸드가 끝난 뒤에 끝낼 수 있다');
  let winner = -1;
  match.stacks.forEach((x, s) => {
    if (!match.left[s] && (winner < 0 || x > match.stacks[winner]!)) winner = s;
  });
  if (winner < 0) winner = 0;
  return { state: { ...match, winner }, events: [{ t: 'matchEnd', winner }] };
}

/** 선물한 뒤 남겨야 하는 최소 스택 (다음 핸드의 빅 블라인드) — 0이 되면 탈락도 아니고 참가도 못 하는 상태가 생긴다 */
export function donateMinKeep(match: MMatchState): number {
  return blindsFor(match.config, match.handNo + 1).bb;
}

/**
 * 칩 선물 (D-041): from이 to에게 amount를 준다. 게임 안의 칩 총량은 그대로다.
 * 핸드 사이에는 언제나, 핸드 중에는 두 사람 모두 그 핸드에 살아 있지 않을 때만 (살아 있는 스택을 바꾸면 올인·사이드 팟이 틀어진다).
 */
export function donateMulti(match: MMatchState, from: number, to: number, amount: number): MStepResult {
  if (match.winner !== null) throw new Error('이미 끝난 매치다');
  if (from === to) throw new Error('자신에게는 줄 수 없다');
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('금액이 잘못됐다');
  for (const s of [from, to]) {
    if (!Number.isInteger(s) || s < 0 || s >= match.n) throw new Error('없는 좌석이다');
    if (match.left[s]) throw new Error('나간 사람이다');
  }
  if (match.out[from]) throw new Error('탈락한 사람은 줄 수 없다');
  const h = match.hand;
  const inProgress = !!h && !h.result;
  if (inProgress) {
    for (const s of [from, to]) if (live(h, s)) throw new Error('핸드에 참가 중인 사람은 폴드한 뒤에만 가능하다');
  }
  const stacks = (inProgress ? h.stacks : match.stacks).slice();
  const keep = donateMinKeep(match);
  if (stacks[from]! - amount < keep) throw new Error(`최소 ${keep}은 남겨야 한다`);
  // 탈락한 사람에게 주면 다음 핸드부터 다시 참가한다 — 적어도 빅 블라인드 하나는 줘야 한다
  const revive = !!match.out[to];
  if (revive && amount < keep) throw new Error(`탈락한 사람에게는 적어도 ${keep}을 줘야 한다`);
  stacks[from]! -= amount;
  stacks[to]! += amount;
  const out = revive ? match.out.map((o, s) => (s === to ? false : o)) : match.out;
  const declined = revive ? match.declined.map((d, s) => (s === to ? false : d)) : match.declined;
  // 핸드 사이에는 match.stacks가 기준, 핸드 중에는 hand.stacks가 기준(끝나면 finish가 복사한다)
  const state: MMatchState = inProgress ? { ...match, out, declined, hand: { ...cloneHand(h), stacks } } : { ...match, out, declined, stacks };
  return { state, events: [{ t: 'donate', from, to, amount, stacks: stacks.slice() }] };
}

/** 콜되지 않은 초과분: 가장 많이 건 사람이 두 번째보다 더 건 만큼 돌려준다 */
function returnUncalled(h: MHandState, events: MEvent[]): void {
  const order = h.bets.map((b, s) => [b, s] as const).sort((x, y) => y[0] - x[0]);
  const [top, second] = [order[0]!, order[1]!];
  const excess = top[0] - second[0];
  if (excess <= 0) return;
  const s = top[1];
  h.bets[s]! -= excess;
  h.stacks[s]! += excess;
  h.contributed[s]! -= excess;
  events.push({ t: 'betReturned', seat: s, amount: excess });
}

/** 낸 총액으로 메인·사이드 팟을 나눈다. 폴드한 사람의 칩은 들어가지만 가져갈 자격은 없다 */
export function computePots(contributed: readonly number[], folded: readonly boolean[], inHand: readonly boolean[]): MPot[] {
  const contenders = contributed.map((_, s) => s).filter((s) => inHand[s] && !folded[s]);
  const levels = [...new Set(contenders.map((s) => contributed[s]!))].filter((x) => x > 0).sort((a, b) => a - b);
  const pots: MPot[] = [];
  let prev = 0;
  for (const L of levels) {
    const amount = contributed.reduce((sum, c) => sum + Math.max(0, Math.min(c, L) - prev), 0);
    const eligible = contenders.filter((s) => contributed[s]! >= L);
    if (amount > 0) {
      // 자격자가 같은 이웃 팟은 하나로 (같은 사람들끼리 다투는 팟)
      const last = pots.at(-1);
      if (last && last.eligible.length === eligible.length) last.amount += amount;
      else pots.push({ amount, eligible });
    }
    prev = L;
  }
  // 폴드한 사람이 모든 자격자보다 더 낸 칩 (드묾)은 마지막 팟에
  const total = contributed.reduce((a, b) => a + b, 0);
  const counted = pots.reduce((a, p) => a + p.amount, 0);
  if (total > counted && pots.length) pots.at(-1)!.amount += total - counted;
  return pots;
}

function collectBets(h: MHandState, events: MEvent[]): void {
  const sum = h.bets.reduce((a, b) => a + b, 0);
  if (sum === 0) return;
  h.pot += sum;
  h.bets = h.bets.map(() => 0);
  events.push({ t: 'collect', pot: h.pot, pots: computePots(h.contributed, h.folded, h.inHand).map((p) => p.amount) });
}

const NEXT_STREET: Record<Street, Street> = { preflop: 'flop', flop: 'turn', turn: 'river', river: 'showdown', showdown: 'showdown' };

function dealStreet(h: MHandState, events: MEvent[]): void {
  const street = NEXT_STREET[h.street];
  const burn = draw(h);
  h.burned.push(burn);
  events.push({ t: 'burn', card: burn });
  const cards = Array.from({ length: street === 'flop' ? 3 : 1 }, () => draw(h));
  h.board.push(...cards);
  h.street = street;
  events.push({ t: 'street', street, cards, board: h.board.slice() });
}

function endStreet(h: MHandState, events: MEvent[]): void {
  returnUncalled(h, events);
  collectBets(h, events);
  const canBet = liveSeats(h).filter((s) => h.stacks[s]! > 0).length;
  if (h.street === 'river' || canBet <= 1) {
    // 런잇 트와이스 (D-042): 모두 올인이고 보드가 남았고 둘 이상 다투면, 남은 보드를 한 번 더 깐다
    const twice = h.runItTwice && canBet <= 1 && h.board.length < 5 && liveSeats(h).length >= 2;
    const dealt = h.board.length;
    while (h.board.length < 5) dealStreet(h, events);
    if (twice) {
      h.board2 = h.board.slice(0, dealt);
      while (h.board2.length < 5) {
        const burn = draw(h);
        h.burned.push(burn);
        events.push({ t: 'burn', card: burn });
        const cards = Array.from({ length: h.board2.length === 0 ? 3 : 1 }, () => draw(h));
        h.board2.push(...cards);
        events.push({ t: 'street2', cards, board: h.board2.slice() });
      }
    }
    showdown(h, events);
    return;
  }
  dealStreet(h, events);
  h.bets = h.bets.map(() => 0);
  h.acted = h.acted.map(() => false);
  h.lastRaiseSize = h.bb;
  h.toAct = firstToAct(h);
  if (h.toAct === null) endStreet(h, events);
}

function endByFold(h: MHandState, events: MEvent[]): void {
  returnUncalled(h, events);
  collectBets(h, events);
  const w = liveSeats(h)[0]!;
  const won = h.stacks.map(() => 0);
  won[w] = h.pot;
  const pots: MPotAward[] = [{ amount: h.pot, eligible: [w], winners: [w], shares: [h.pot] }];
  award(h, events, won, pots, 'fold', []);
}

/** 버튼 왼쪽부터의 거리 (홀수 칩 순서) */
const leftOfButton = (h: MHandState, s: number) => (s - h.button - 1 + h.n) % h.n;

function showdown(h: MHandState, events: MEvent[]): void {
  h.street = 'showdown';
  const contenders = liveSeats(h);
  const shown: MShowHand[] = contenders
    .sort((a, b) => leftOfButton(h, a) - leftOfButton(h, b))
    .map((s) => {
      const b = bestFive([...h.hole[s]!, ...h.board]);
      return { seat: s, hole: h.hole[s]!.slice(), score: b.score, bestFive: b.five };
    });
  const second: MShowHand[] | undefined = h.board2
    ? contenders.map((s) => {
        const b = bestFive([...h.hole[s]!, ...h.board2!]);
        return { seat: s, hole: h.hole[s]!.slice(), score: b.score, bestFive: b.five };
      })
    : undefined;
  events.push(second ? { t: 'showdown', hands: shown, second } : { t: 'showdown', hands: shown });
  const scoreOf = new Map(shown.map((x) => [x.seat, evaluate([...x.hole, ...h.board])]));
  const scoreOf2 = second ? new Map(second.map((x) => [x.seat, evaluate([...x.hole, ...h.board2!])])) : null;

  const won = h.stacks.map(() => 0);
  const split = (p: MPot, scores: Map<number, number>): MPotAward => {
    const best = Math.max(...p.eligible.map((s) => scores.get(s)!));
    const winners = p.eligible.filter((s) => scores.get(s) === best).sort((a, b) => leftOfButton(h, a) - leftOfButton(h, b));
    const base = Math.floor(p.amount / winners.length);
    let odd = p.amount - base * winners.length;
    const shares = winners.map(() => base + (odd-- > 0 ? 1 : 0));
    winners.forEach((s, i) => (won[s]! += shares[i]!));
    return { ...p, winners, shares };
  };
  // 런잇 트와이스: 팟마다 반씩 (홀수 칩은 첫 번째 보드) 두 보드의 승자에게
  const pots: MPotAward[] = computePots(h.contributed, h.folded, h.inHand).flatMap((p) =>
    scoreOf2 ? [split({ ...p, amount: Math.ceil(p.amount / 2) }, scoreOf), split({ ...p, amount: Math.floor(p.amount / 2) }, scoreOf2)] : [split(p, scoreOf)],
  );
  award(h, events, won, pots, 'showdown', shown, second);
}

function award(h: MHandState, events: MEvent[], won: number[], pots: MPotAward[], endedBy: MHandResult['endedBy'], shown: MShowHand[], second?: MShowHand[]): void {
  const pot = h.pot;
  won.forEach((w, s) => (h.stacks[s]! += w));
  h.pot = 0;
  h.toAct = null;
  events.push({ t: 'award', pots, won: won.slice(), stacks: h.stacks.slice() });
  h.result = {
    endedBy,
    pot,
    won,
    deltas: h.stacks.map((x, s) => x - h.stacksStart[s]!),
    winners: won.map((w, s) => (w > 0 ? s : -1)).filter((s) => s >= 0),
    pots,
    shown,
    ...(second ? { second } : {}),
  };
  events.push({ t: 'handEnd', result: h.result });
}

/** 핸드가 끝났으면 스택을 반영하고 탈락·우승을 판정한다 */
function finish(match: MMatchState, h: MHandState, events: MEvent[]): MStepResult {
  if (!h.result) return { state: { ...match, hand: h }, events };
  const stacks = h.stacks.slice();
  const out = match.out.slice();
  for (let s = 0; s < match.n; s++) {
    if (h.inHand[s] && !match.left[s] && stacks[s] === 0 && !out[s]) {
      out[s] = true;
      events.push({ t: 'playerOut', seat: s, reason: 'busted' });
    }
  }
  const m: MMatchState = { ...match, hand: h, stacks, out };
  return { state: settle(m, events), events };
}

export function toMultiView(match: MMatchState, seat: number): MView {
  const h = match.hand;
  if (!h) throw new Error('진행 중인 핸드가 없다');
  return {
    seat,
    n: h.n,
    handNo: h.handNo,
    street: h.street,
    button: h.button,
    sb: h.sb,
    bb: h.bb,
    hole: h.hole[seat]!.slice(),
    board: h.board.slice(),
    stacks: h.stacks.slice(),
    bets: h.bets.slice(),
    pot: h.pot,
    folded: h.folded.slice(),
    inHand: h.inHand.slice(),
    toAct: h.toAct,
    log: h.log.map((e) => ({ ...e })),
    legal: h.toAct === seat && !h.result ? getMultiLegal(h) : null,
  };
}
