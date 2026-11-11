import type { Rationale } from './ai';
import { type Card, cardToString, parseCards } from './cards';
import { remainingCards, shuffledDeck } from './deck';
import { monteCarloEquity } from './equity';
import { describeScore, handName } from './evaluator';
import {
  type Action,
  applyAction,
  createMatch,
  ENGINE_VERSION,
  type GameEvent,
  type HandState,
  type LoggedAction,
  type MatchConfig,
  type Pair,
  type Seat,
  startHand,
  type Street,
} from './game';
import { createRng } from './rng';
import { startingHandKey } from './startingHands';

// 저장용 기록 형식 (architecture.md 5장). DB·브라우저와 무관한 순수 함수만 둔다.

export const SCHEMA_VERSION = 1;

/** 코치·리플레이가 다루는 핸드 기록: 1대1 또는 다인원 (D-037) */
export type AnyHandRecord = HandRecord | import('./multi/records').MultiHandRecord;


export type MatchResult = 'win' | 'loss' | 'abandoned' | 'in-progress';

export interface MatchRecord {
  id: string;
  schemaVersion: typeof SCHEMA_VERSION;
  startedAt: number;
  endedAt: number | null;
  seed: string;
  /** AI 난이도. 온라인 사람 상대는 'human' (D-034) */
  difficulty: 'easy' | 'normal' | 'hard' | 'master' | 'human';
  opponentName?: string;
  /** 다인원 방: 좌석 순서의 이름 (0 = 나) */
  players?: string[];
  config: MatchConfig;
  result: MatchResult;
  handsPlayed: number;
  finalStacks: Pair<number>;
}

export interface StreetEquityRecord {
  street: Street;
  win: number;
  tie: number;
  lose: number;
  n: number;
  /** true = 관전 시점 완전 탐색, false = 플레이어 시점 몬테카를로 */
  exact: boolean;
}

export interface HandRecord {
  id: string;
  matchId: string;
  handNo: number;
  startedAt: number;
  endedAt: number;
  engineVersion: string;
  /** 이 핸드의 덱 시드 (리플레이 결정론 검증용) */
  seed: string;
  dealer: Seat;
  blinds: { sb: number; bb: number; level: number };
  stacksStart: Pair<number>;
  /** 사람이 읽을 수 있는 카드 표기 ("As"). AI 카드도 저장 (리플레이·코치용) */
  hole: Pair<string[]>;
  board: string[];
  /** 사람(좌석 0) 기준 169 키 "AKs" */
  startingHand: string;
  /** 사람 핸드의 프리플랍 승률 (무작위 상대 가정, 핸드 종류별 고정값) */
  preflopEquity: number;
  /** 행동 순서 전체 (리플레이 원본, D-016) */
  events: GameEvent[];
  actions: LoggedAction[];
  /** 스트리트별 사람 승률 (화면에서 계산된 값) */
  equity: StreetEquityRecord[];
  aiDecisions: Rationale[];
  result: {
    winner: Seat | 'split';
    endedBy: 'fold' | 'showdown';
    pot: number;
    /** 사람 기준 칩 증감 */
    playerDelta: number;
    showdown: boolean;
    /** 사람이 폴드한 스트리트 (폴드 안 했으면 null) */
    humanFoldStreet: Street | null;
    handNames?: Pair<string>;
    descriptions?: Pair<string>;
    bestFive?: Pair<string[]>;
  };
}

const toStrings = (cards: readonly Card[]) => cards.map(cardToString);

/** 169 핸드 종류별 프리플랍 승률 (무작위 상대) — 처음 쓸 때 계산해 캐시 */
const preflopCache = new Map<string, number>();
export function preflopEquityVsRandom(hole: readonly Card[]): number {
  const key = startingHandKey(hole[0]!, hole[1]!);
  let v = preflopCache.get(key);
  if (v === undefined) {
    v = monteCarloEquity({ hero: hole, board: [], seed: `preflop/${key}`, iterations: 20_000 }).equity;
    preflopCache.set(key, v);
  }
  return v;
}

export function buildHandRecord(args: {
  id: string;
  matchId: string;
  hand: HandState;
  events: GameEvent[];
  startedAt: number;
  endedAt: number;
  equity: StreetEquityRecord[];
  aiDecisions: Rationale[];
}): HandRecord {
  const { hand: h } = args;
  const r = h.result;
  if (!r) throw new Error('끝나지 않은 핸드는 기록하지 않는다');
  const humanFold = h.log.find((a) => a.seat === 0 && a.kind === 'fold');
  return {
    id: args.id,
    matchId: args.matchId,
    handNo: h.handNo,
    startedAt: args.startedAt,
    endedAt: args.endedAt,
    engineVersion: ENGINE_VERSION,
    seed: h.seed,
    dealer: h.dealer,
    blinds: { sb: h.sb, bb: h.bb, level: h.level },
    stacksStart: [...h.stacksStart],
    hole: [toStrings(h.hole[0]), toStrings(h.hole[1])],
    board: toStrings(h.board),
    startingHand: startingHandKey(h.hole[0][0]!, h.hole[0][1]!),
    preflopEquity: preflopEquityVsRandom(h.hole[0]),
    events: args.events,
    actions: h.log.map((a) => ({ ...a })),
    equity: args.equity,
    aiDecisions: args.aiDecisions,
    result: {
      winner: r.winner,
      endedBy: r.endedBy,
      pot: r.pot,
      playerDelta: r.deltas[0],
      showdown: r.endedBy === 'showdown',
      humanFoldStreet: humanFold ? humanFold.street : null,
      ...(r.scores && r.bestFive
        ? {
            handNames: [handName(r.scores[0]), handName(r.scores[1])] as Pair<string>,
            descriptions: [describeScore(r.scores[0]), describeScore(r.scores[1])] as Pair<string>,
            bestFive: [toStrings(r.bestFive[0]), toStrings(r.bestFive[1])] as Pair<string[]>,
          }
        : {}),
    },
  };
}

/** 기록된 행동을 엔진 Action으로 */
function toAction(a: LoggedAction): Action {
  if (a.kind === 'bet' || a.kind === 'raise') return { type: 'raise', to: a.to };
  return { type: a.kind };
}

/**
 * 결정론 검증: 저장된 시드·스택·딜러·행동만으로 현재 엔진을 다시 돌려 같은 이벤트가 나오는지 (D-016)
 * handStart(핸드 번호·레벨은 재실행 환경에서 달라짐)는 비교에서 뺀다.
 */
export function replayHand(rec: HandRecord): GameEvent[] {
  let m = createMatch(
    { startingStack: rec.stacksStart[0], blindLevels: [[rec.blinds.sb, rec.blinds.bb]], handsPerLevel: null },
    'replay',
    { stacks: rec.stacksStart, firstDealer: rec.dealer, deckFor: () => shuffledDeck(createRng(rec.seed)) },
  );
  const start = startHand(m);
  m = start.state;
  const events = [...start.events];
  for (const a of rec.actions) {
    const r = applyAction(m, a.seat, toAction(a));
    m = r.state;
    events.push(...r.events);
  }
  return events;
}

export function sameOutcome(a: GameEvent[], b: GameEvent[]): boolean {
  const strip = (es: GameEvent[]) => JSON.stringify(es.filter((e) => e.t !== 'handStart' && e.t !== 'matchEnd'));
  return strip(a) === strip(b);
}

/**
 * 기록된 카드로 덱을 복원한다 (배분 순서: BB·SB 교대 2장, 번, 플랍 3, 번, 턴, 번, 리버).
 * 번 카드는 기록에 없으므로 남은 카드로 채운다 — 진행에는 영향이 없다.
 * 시드로 복원하는 replayHand와 달리 덱이 고정된 테스트 기록·다른 엔진 버전의 기록에도 쓸 수 있다 (코치용).
 */
export function deckFromRecord(rec: Pick<HandRecord, 'hole' | 'board' | 'dealer'>): Card[] {
  const sb = parseCards(rec.hole[rec.dealer].join(' '));
  const bb = parseCards(rec.hole[rec.dealer === 0 ? 1 : 0].join(' '));
  const board = parseCards(rec.board.join(' '));
  const filler = remainingCards([...sb, ...bb, ...board]);
  const take = () => filler.shift()!;
  const deck = [bb[0]!, sb[0]!, bb[1]!, sb[1]!];
  deck.push(take(), board[0] ?? take(), board[1] ?? take(), board[2] ?? take());
  deck.push(take(), board[3] ?? take());
  deck.push(take(), board[4] ?? take());
  return [...deck, ...filler];
}

/** 카드 문자열 검증 (가져오기용) */
export function validCards(cards: unknown): cards is string[] {
  if (!Array.isArray(cards) || !cards.every((c) => typeof c === 'string')) return false;
  try {
    return parseCards(cards.join(' ')).length === cards.length;
  } catch {
    return false;
  }
}
