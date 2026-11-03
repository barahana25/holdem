import type { Card } from '../cards';
import { shuffledDeck } from '../deck';
import { bestFive } from '../evaluator';
import { createRng, deriveSeed } from '../rng';
import { blindsFor } from './blinds';
import { currentBet, firstToAct, getLegalActions, nextToAct, other } from './rules';
import type {
  Action,
  ActionKind,
  GameEvent,
  HandResult,
  HandState,
  MatchConfig,
  MatchState,
  Pair,
  Seat,
  StepResult,
  Street,
} from './types';

// 게임 진행 엔진 (D-007): 불변 상태 + 순수 함수 + 이벤트
// 공개 함수는 입력 상태를 바꾸지 않는다. 내부에서는 복사본을 고쳐 쓰고 이벤트를 쌓는다.

export const ENGINE_VERSION = '1';

export interface MatchOptions {
  /** 시나리오용 시작 스택 (기본: 양쪽 config.startingStack) */
  stacks?: Pair<number>;
  /** 첫 핸드 딜러 (기본: 시드로 결정) */
  firstDealer?: Seat;
  /** 테스트용 덱 고정 */
  deckFor?: (handNo: number) => Card[];
}

export function createMatch(config: MatchConfig, seed: string, opts: MatchOptions = {}): MatchState {
  const firstDealer = opts.firstDealer ?? (createRng(deriveSeed(seed, 'button')).int(2) as Seat);
  return {
    config,
    seed,
    handNo: 0,
    // startHand에서 교대하므로 미리 반대로 둔다
    dealer: other(firstDealer),
    stacks: opts.stacks ? [opts.stacks[0], opts.stacks[1]] : [config.startingStack, config.startingStack],
    hand: null,
    winner: null,
    deckFor: opts.deckFor,
  };
}

/** 양쪽 스택 + 팟 + 베팅. 매치 내내 일정해야 한다 */
export function totalChips(m: MatchState): number {
  const h = m.hand;
  if (!h || h.result) return m.stacks[0] + m.stacks[1];
  return h.stacks[0] + h.stacks[1] + h.bets[0] + h.bets[1] + h.pot;
}

function cloneHand(h: HandState): HandState {
  return {
    ...h,
    burned: h.burned.slice(),
    board: h.board.slice(),
    hole: [h.hole[0].slice(), h.hole[1].slice()],
    stacksStart: [...h.stacksStart],
    stacks: [...h.stacks],
    bets: [...h.bets],
    contributed: [...h.contributed],
    acted: [...h.acted],
    log: h.log.slice(),
  };
}

/** 칩을 스택에서 이번 스트리트 베팅으로 옮긴다 */
function putChips(h: HandState, s: Seat, amount: number): void {
  h.stacks[s] -= amount;
  h.bets[s] += amount;
  h.contributed[s] += amount;
}

const draw = (h: HandState): Card => h.deck[h.deckPos++]!;

export function startHand(match: MatchState): StepResult {
  if (match.winner !== null) throw new Error('이미 끝난 매치다');
  if (match.hand && !match.hand.result) throw new Error('진행 중인 핸드가 있다');

  const handNo = match.handNo + 1;
  const dealer = other(match.dealer);
  const { sb, bb, level } = blindsFor(match.config, handNo);
  const seed = deriveSeed(match.seed, 'deck', handNo);
  const deck = match.deckFor ? match.deckFor(handNo).slice() : shuffledDeck(createRng(seed));

  const h: HandState = {
    handNo, seed, level, sb, bb, dealer,
    street: 'preflop',
    deck, deckPos: 0, burned: [], board: [],
    hole: [[], []],
    stacksStart: [...match.stacks],
    stacks: [...match.stacks],
    bets: [0, 0],
    pot: 0,
    contributed: [0, 0],
    toAct: null,
    lastRaiseSize: bb,
    acted: [false, false],
    folded: null,
    log: [],
    result: null,
  };
  const events: GameEvent[] = [{ t: 'handStart', handNo, dealer, sb, bb, level, stacks: [...h.stacks] }];

  // 헤즈업: 딜러가 SB, 상대가 BB. 블라인드보다 칩이 적으면 가진 만큼 내고 올인
  const bbSeat = other(dealer);
  for (const [seat, kind, size] of [[dealer, 'sb', sb], [bbSeat, 'bb', bb]] as const) {
    const amount = Math.min(size, h.stacks[seat]);
    putChips(h, seat, amount);
    events.push({ t: 'blind', seat, kind, amount, allIn: h.stacks[seat] === 0 });
  }

  // 딜러가 상대(BB)부터 한 장씩 교대로 나눠 준다
  for (const index of [0, 1] as const)
    for (const seat of [bbSeat, dealer]) {
      const card = draw(h);
      h.hole[seat].push(card);
      events.push({ t: 'hole', seat, card, index });
    }

  h.toAct = firstToAct(h);
  // 블라인드만으로 양쪽 올인이 되는 등 행동할 사람이 없으면 바로 진행
  if (h.toAct === null) endStreet(h, events);

  return finish({ ...match, handNo, dealer, hand: h }, h, events);
}

export function applyAction(match: MatchState, seat: Seat, action: Action): StepResult {
  const prev = match.hand;
  if (!prev || prev.result) throw new Error('진행 중인 핸드가 없다');
  if (prev.toAct !== seat) throw new Error(`좌석 ${seat}의 차례가 아니다`);

  const legal = getLegalActions(prev);
  const h = cloneHand(prev);
  const events: GameEvent[] = [];
  const o = other(seat);
  const bet = currentBet(h);

  const log = (kind: ActionKind, amount: number) => {
    const entry = {
      seat, street: h.street, kind, amount,
      to: h.bets[seat],
      allIn: kind !== 'fold' && h.stacks[seat] === 0,
      potAfter: h.pot + h.bets[0] + h.bets[1],
    };
    h.log.push(entry);
    events.push({ t: 'action', ...entry });
  };

  // 올인은 상황에 따라 레이즈 또는 콜로 바꿔 처리한다
  let a = action;
  if (a.type === 'allin') {
    if (!legal.canAllIn) throw new Error('지금은 올인할 수 없다');
    a = legal.canRaise ? { type: 'raise', to: legal.maxRaiseTo! } : { type: 'call' };
  }

  switch (a.type) {
    case 'fold': {
      if (!legal.canFold) throw new Error('체크할 수 있을 때는 폴드하지 않는다');
      h.folded = seat;
      log('fold', 0);
      h.toAct = null;
      endByFold(h, events);
      return finish(match, h, events);
    }
    case 'check': {
      if (!legal.canCheck) throw new Error('상대 베팅이 있어 체크할 수 없다');
      h.acted[seat] = true;
      log('check', 0);
      break;
    }
    case 'call': {
      if (!legal.canCall) throw new Error('콜할 베팅이 없다');
      putChips(h, seat, legal.callAmount);
      h.acted[seat] = true;
      log('call', legal.callAmount);
      break;
    }
    case 'raise': {
      if (!legal.canRaise) throw new Error('지금은 레이즈할 수 없다');
      const to = a.to;
      const maxTo = legal.maxRaiseTo!;
      if (!Number.isInteger(to) || to > maxTo) throw new Error(`레이즈 금액 오류: ${to} (최대 ${maxTo})`);
      // 최소 레이즈 미만은 올인일 때만 허용
      if (to < bet + h.lastRaiseSize && to !== maxTo)
        throw new Error(`최소 레이즈는 ${legal.minRaiseTo}까지다 (요청 ${to})`);
      const raiseSize = to - bet;
      const added = to - h.bets[seat];
      putChips(h, seat, added);
      if (raiseSize >= h.lastRaiseSize) {
        // 완전 레이즈: 상대에게 다시 레이즈할 기회가 생긴다
        h.lastRaiseSize = raiseSize;
        h.acted[o] = false;
      }
      h.acted[seat] = true;
      log(bet === 0 ? 'bet' : 'raise', added);
      break;
    }
  }

  h.toAct = nextToAct(h, seat);
  if (h.toAct === null) endStreet(h, events);
  return finish(match, h, events);
}

/** 콜되지 않은 초과분을 돌려준다 */
function returnUncalled(h: HandState, events: GameEvent[]): void {
  const hi: Seat = h.bets[0] > h.bets[1] ? 0 : 1;
  const excess = h.bets[hi] - h.bets[other(hi)];
  if (excess <= 0) return;
  h.bets[hi] -= excess;
  h.stacks[hi] += excess;
  h.contributed[hi] -= excess;
  events.push({ t: 'betReturned', seat: hi, amount: excess });
}

function collectBets(h: HandState, events: GameEvent[]): void {
  if (h.bets[0] + h.bets[1] === 0) return;
  h.pot += h.bets[0] + h.bets[1];
  h.bets = [0, 0];
  events.push({ t: 'collect', pot: h.pot });
}

const NEXT_STREET: Record<Street, Street> = {
  preflop: 'flop', flop: 'turn', turn: 'river', river: 'showdown', showdown: 'showdown',
};

function dealStreet(h: HandState, events: GameEvent[]): void {
  const street = NEXT_STREET[h.street];
  const burn = draw(h);
  h.burned.push(burn);
  events.push({ t: 'burn', card: burn });
  const cards = Array.from({ length: street === 'flop' ? 3 : 1 }, () => draw(h));
  h.board.push(...cards);
  h.street = street;
  events.push({ t: 'street', street, cards, board: h.board.slice() });
}

function endStreet(h: HandState, events: GameEvent[]): void {
  returnUncalled(h, events);
  collectBets(h, events);

  const someoneAllIn = h.stacks[0] === 0 || h.stacks[1] === 0;
  if (h.street === 'river' || someoneAllIn) {
    // 더 이상 베팅이 없으므로 남은 보드를 모두 공개하고 쇼다운
    while (h.board.length < 5) dealStreet(h, events);
    showdown(h, events);
    return;
  }

  dealStreet(h, events);
  h.bets = [0, 0];
  h.acted = [false, false];
  h.lastRaiseSize = h.bb;
  h.toAct = firstToAct(h);
}

function endByFold(h: HandState, events: GameEvent[]): void {
  returnUncalled(h, events);
  collectBets(h, events);
  const winner = other(h.folded!);
  const won: Pair<number> = [0, 0];
  won[winner] = h.pot;
  award(h, events, winner, won, 'fold');
}

function showdown(h: HandState, events: GameEvent[]): void {
  h.street = 'showdown';
  const b0 = bestFive([...h.hole[0], ...h.board]);
  const b1 = bestFive([...h.hole[1], ...h.board]);
  const scores: Pair<number> = [b0.score, b1.score];
  const best: Pair<Card[]> = [b0.five, b1.five];
  events.push({ t: 'showdown', hole: [h.hole[0].slice(), h.hole[1].slice()], scores, bestFive: best });

  const won: Pair<number> = [0, 0];
  let winner: Seat | 'split';
  if (scores[0] === scores[1]) {
    // 찹: 홀수 칩은 비딜러(BB)에게 (D-010)
    winner = 'split';
    const half = Math.floor(h.pot / 2);
    won[h.dealer] = half;
    won[other(h.dealer)] = h.pot - half;
  } else {
    winner = scores[0] > scores[1] ? 0 : 1;
    won[winner] = h.pot;
  }
  award(h, events, winner, won, 'showdown', scores, best);
}

function award(
  h: HandState,
  events: GameEvent[],
  winner: Seat | 'split',
  won: Pair<number>,
  endedBy: HandResult['endedBy'],
  scores?: Pair<number>,
  best?: Pair<Card[]>,
): void {
  const pot = h.pot;
  h.stacks[0] += won[0];
  h.stacks[1] += won[1];
  h.pot = 0;
  h.toAct = null;
  events.push({ t: 'award', winner, won, stacks: [...h.stacks] });
  h.result = {
    endedBy, winner, pot, won,
    deltas: [h.stacks[0] - h.stacksStart[0], h.stacks[1] - h.stacksStart[1]],
    ...(scores && best ? { scores, bestFive: best } : {}),
  };
  events.push({ t: 'handEnd', result: h.result });
}

/** 핸드가 끝났으면 매치 스택을 갱신하고 탈락 여부를 판정한다 */
function finish(match: MatchState, h: HandState, events: GameEvent[]): StepResult {
  if (!h.result) return { state: { ...match, hand: h }, events };
  const stacks: Pair<number> = [h.stacks[0], h.stacks[1]];
  let winner: Seat | null = null;
  if (stacks[0] === 0) winner = 1;
  else if (stacks[1] === 0) winner = 0;
  if (winner !== null) events.push({ t: 'matchEnd', winner });
  return { state: { ...match, hand: h, stacks, winner }, events };
}
