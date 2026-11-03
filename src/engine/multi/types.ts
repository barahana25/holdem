import type { Card } from '../cards';
import type { HandScore } from '../evaluator';
import type { Action, ActionKind, LegalActions, MatchConfig, Street } from '../game';

// 다인원(2~10명) 엔진 타입 (D-037). 1대1 엔진(engine/game)과 별개로, 온라인 방에서만 쓴다.
// 좌석은 0..n-1 숫자, 시계 방향 = 좌석 번호 증가. 2명만 남으면 헤즈업 규칙(딜러 = SB)을 따른다.

export type { Action, ActionKind, MatchConfig, Street };

export type MLegal = Omit<LegalActions, 'seat'> & { seat: number };

export interface MLoggedAction {
  seat: number;
  street: Street;
  kind: ActionKind;
  /** 이번 행동으로 새로 낸 칩 */
  amount: number;
  /** 행동 후 이번 스트리트 베팅 총액 */
  to: number;
  allIn: boolean;
  /** 행동 후 팟 + 모든 베팅 */
  potAfter: number;
}

/** 팟 하나 (메인 또는 사이드). eligible = 이 팟을 가져갈 수 있는 좌석 */
export interface MPot {
  amount: number;
  eligible: number[];
}

export interface MPotAward extends MPot {
  winners: number[];
  /** 좌석별 받은 금액 (winners와 같은 순서) */
  shares: number[];
}

export interface MShowHand {
  seat: number;
  hole: Card[];
  score: HandScore;
  bestFive: Card[];
}

export interface MHandResult {
  endedBy: 'fold' | 'showdown';
  pot: number;
  /** 좌석별 받은 칩 */
  won: number[];
  /** 좌석별 핸드 시작 대비 증감 */
  deltas: number[];
  /** 칩을 받은 좌석 */
  winners: number[];
  pots: MPotAward[];
  /** 쇼다운에 간 손 (폴드로 끝나면 빈 배열) */
  shown: MShowHand[];
  /** 런잇 트와이스: 두 번째 보드의 손 (D-042). pots는 각 팟이 두 개로 나뉘어 들어 있다 */
  second?: MShowHand[];
}

export type MEvent =
  | { t: 'handStart'; handNo: number; button: number; sb: number; bb: number; level: number; stacks: number[]; inHand: boolean[] }
  | { t: 'blind'; seat: number; kind: 'sb' | 'bb'; amount: number; allIn: boolean }
  | { t: 'hole'; seat: number; card: Card; index: 0 | 1 }
  | ({ t: 'action' } & MLoggedAction)
  | { t: 'betReturned'; seat: number; amount: number }
  | { t: 'collect'; pot: number; pots: number[] }
  | { t: 'burn'; card: Card }
  | { t: 'street'; street: Street; cards: Card[]; board: Card[] }
  | { t: 'showdown'; hands: MShowHand[]; second?: MShowHand[] }
  /** 런잇 트와이스 두 번째 보드 (D-042). board = 두 번째 보드 전체 */
  | { t: 'street2'; cards: Card[]; board: Card[] }
  /** 다시 사기 (D-042): 탈락한 사람이 시작 칩으로 돌아온다 */
  | { t: 'rebuy'; seat: number; amount: number; stacks: number[] }
  | { t: 'award'; pots: MPotAward[]; won: number[]; stacks: number[] }
  | { t: 'handEnd'; result: MHandResult }
  | { t: 'playerOut'; seat: number; reason: 'busted' | 'left' }
  /** 칩 선물 (D-041): from이 to에게 amount를 준다. stacks = 준 뒤의 스택 */
  | { t: 'donate'; from: number; to: number; amount: number; stacks: number[] }
  | { t: 'matchEnd'; winner: number };

export interface MHandState {
  handNo: number;
  seed: string;
  level: number;
  sb: number;
  bb: number;
  n: number;
  button: number;
  sbSeat: number | null;
  bbSeat: number;
  street: Street;
  deck: Card[];
  deckPos: number;
  burned: Card[];
  board: Card[];
  /** 런잇 트와이스 두 번째 보드 (없으면 null) */
  board2: Card[] | null;
  runItTwice: boolean;
  /** 이번 핸드에 카드를 받았는가 */
  inHand: boolean[];
  hole: Card[][];
  stacksStart: number[];
  stacks: number[];
  bets: number[];
  /** 이번 핸드에 낸 총액 (사이드 팟 계산의 근거) */
  contributed: number[];
  folded: boolean[];
  /** 마지막 완전 레이즈 이후 행동했는가 (D-009와 같은 규칙) */
  acted: boolean[];
  /** 이전 스트리트까지 모인 팟 */
  pot: number;
  toAct: number | null;
  lastRaiseSize: number;
  log: MLoggedAction[];
  result: MHandResult | null;
}

export interface MMatchState {
  config: MatchConfig;
  seed: string;
  n: number;
  handNo: number;
  /** 지난(또는 진행 중) 핸드의 버튼. 첫 핸드 전에는 -1 */
  button: number;
  stacks: number[];
  /** 칩을 잃어 탈락 */
  out: boolean[];
  /** 방을 나감 (남은 칩은 게임에서 빠진다) */
  left: boolean[];
  /** 다시 산 횟수 (D-042) */
  rebuysUsed: number[];
  /** 다시 사기를 거절함 (탈락 확정) */
  declined: boolean[];
  hand: MHandState | null;
  winner: number | null;
  deckFor?: (handNo: number) => Card[];
  firstButton?: number;
}

export interface MStepResult {
  state: MMatchState;
  events: MEvent[];
}

/** 한 플레이어가 볼 수 있는 정보 (상대 홀카드 없음) */
export interface MView {
  seat: number;
  n: number;
  handNo: number;
  street: Street;
  button: number;
  sb: number;
  bb: number;
  hole: Card[];
  board: Card[];
  stacks: number[];
  bets: number[];
  pot: number;
  folded: boolean[];
  inHand: boolean[];
  toAct: number | null;
  log: MLoggedAction[];
  legal: MLegal | null;
}
