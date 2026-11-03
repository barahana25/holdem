import type { Card } from '../cards';
import type { HandScore } from '../evaluator';

/** 0 = 사람, 1 = 컴퓨터 */
export type Seat = 0 | 1;
export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
export type Pair<T> = [T, T];

/** 레이즈 금액은 "이번 스트리트 총액(to)" 기준 (D-008) */
export type Action =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number }
  | { type: 'allin' };

export interface MatchConfig {
  startingStack: number;
  /** [SB, BB] 레벨표. 첫 레벨이 시작 블라인드 */
  blindLevels: readonly (readonly [number, number])[];
  /** N핸드마다 다음 레벨. null이면 상승 없음 */
  handsPerLevel: number | null;
  /** 다인원 방 설정 (D-042). 1대1 엔진은 무시한다 */
  /** 토너먼트(칩 0 = 탈락) 또는 캐시 게임(방장이 끝낼 때까지, 리바이 무제한) */
  mode?: 'tournament' | 'cash';
  /** 토너먼트에서 한 사람이 다시 살 수 있는 횟수 (기본 0) */
  rebuys?: number;
  /** 모두 올인이면 남은 보드를 두 번 깔아 팟을 반씩 (런잇 트와이스) */
  runItTwice?: boolean;
}

export interface LegalActions {
  seat: Seat;
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  /** 실제로 내야 하는 금액 (스택보다 크면 스택만큼 = 올인 콜) */
  callAmount: number;
  canRaise: boolean;
  /** 레이즈 가능할 때 최소 총액. 스택이 부족하면 올인 총액과 같다 */
  minRaiseTo: number | null;
  maxRaiseTo: number | null;
  /** 이번 스트리트에 아직 베팅이 없으면 "베팅", 있으면 "레이즈" */
  isBet: boolean;
  canAllIn: boolean;
}

export type ActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export interface LoggedAction {
  seat: Seat;
  street: Street;
  kind: ActionKind;
  /** 이번 행동으로 새로 낸 칩 */
  amount: number;
  /** 행동 후 이번 스트리트 베팅 총액 */
  to: number;
  allIn: boolean;
  /** 행동 후 팟 + 양쪽 베팅 */
  potAfter: number;
}

export interface HandResult {
  endedBy: 'fold' | 'showdown';
  winner: Seat | 'split';
  pot: number;
  /** 각자 팟에서 받은 칩 */
  won: Pair<number>;
  /** 핸드 시작 대비 스택 증감 */
  deltas: Pair<number>;
  scores?: Pair<HandScore>;
  bestFive?: Pair<Card[]>;
}

export interface HandState {
  handNo: number;
  seed: string;
  level: number;
  sb: number;
  bb: number;
  dealer: Seat;
  street: Street;
  /** 셔플된 덱 52장 전체와 다음에 뽑을 위치 */
  deck: Card[];
  deckPos: number;
  burned: Card[];
  board: Card[];
  hole: Pair<Card[]>;
  stacksStart: Pair<number>;
  /** 테이블 앞에 남은 칩 */
  stacks: Pair<number>;
  /** 이번 스트리트 베팅 */
  bets: Pair<number>;
  /** 이전 스트리트까지 모인 팟 */
  pot: number;
  /** 이번 핸드에 낸 총액 */
  contributed: Pair<number>;
  toAct: Seat | null;
  /** 직전 완전 레이즈의 증가분 (최소 레이즈 기준) */
  lastRaiseSize: number;
  /** 마지막 완전 레이즈 이후 행동했는지. 행동했으면 불완전 올인 레이즈에 다시 레이즈할 수 없다 (D-009) */
  acted: Pair<boolean>;
  folded: Seat | null;
  log: LoggedAction[];
  result: HandResult | null;
}

export interface MatchState {
  config: MatchConfig;
  seed: string;
  /** 지금까지 시작한 핸드 수 */
  handNo: number;
  /** 다음(또는 진행 중인) 핸드의 딜러 */
  dealer: Seat;
  /** 핸드 사이의 스택. 핸드 진행 중에는 hand.stacks가 기준 */
  stacks: Pair<number>;
  hand: HandState | null;
  winner: Seat | null;
  /** 테스트·시나리오용 덱 고정 */
  deckFor?: (handNo: number) => Card[];
}

export type GameEvent =
  | { t: 'handStart'; handNo: number; dealer: Seat; sb: number; bb: number; level: number; stacks: Pair<number> }
  | { t: 'blind'; seat: Seat; kind: 'sb' | 'bb'; amount: number; allIn: boolean }
  | { t: 'hole'; seat: Seat; card: Card; index: 0 | 1 }
  | ({ t: 'action' } & LoggedAction)
  | { t: 'betReturned'; seat: Seat; amount: number }
  | { t: 'collect'; pot: number }
  | { t: 'burn'; card: Card }
  | { t: 'street'; street: Street; cards: Card[]; board: Card[] }
  | { t: 'showdown'; hole: Pair<Card[]>; scores: Pair<HandScore>; bestFive: Pair<Card[]> }
  | { t: 'award'; winner: Seat | 'split'; won: Pair<number>; stacks: Pair<number> }
  | { t: 'handEnd'; result: HandResult }
  | { t: 'matchEnd'; winner: Seat };

export interface StepResult {
  state: MatchState;
  events: GameEvent[];
}
