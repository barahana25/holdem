import { type Card, cardToString, parseCards } from '../cards';
import { remainingCards } from '../deck';
import { describeScore, handName } from '../evaluator';
import type { Street } from '../game';
import { preflopEquityVsRandom, type StreetEquityRecord } from '../records';
import { startingHandKey } from '../startingHands';
import type { StatHand } from '../stats/types';
import type { MEvent, MHandState, MLoggedAction } from './types';

// 다인원 핸드 기록 (D-037). "내가 본 것"만 담는다: 내 카드 + 쇼다운에서 공개된 카드.
// 좌석은 이미 내가 0번이 되도록 회전된 상태로 저장한다 (화면·코치·통계가 "나 = 0"을 가정).

export const MULTI_ENGINE_VERSION = 'multi-1';

export interface MultiHandRecord {
  kind: 'multi';
  id: string;
  matchId: string;
  handNo: number;
  startedAt: number;
  endedAt: number;
  engineVersion: string;
  n: number;
  /** 좌석별 이름 (0 = 나) */
  names: string[];
  button: number;
  blinds: { sb: number; bb: number; level: number };
  stacksStart: number[];
  inHand: boolean[];
  /** 좌석별 홀카드: 나는 항상, 다른 사람은 쇼다운에서 공개됐을 때만 (아니면 빈 배열) */
  hole: string[][];
  board: string[];
  startingHand: string;
  /** 무작위 상대 1명 기준 프리플랍 승률 (히트맵이 1대1 기록과 같은 기준을 쓰도록) */
  preflopEquity: number;
  /** 내가 본 이벤트 (다른 사람 홀카드는 가려짐, 쇼다운 공개분만 보임) */
  events: MEvent[];
  actions: MLoggedAction[];
  equity: StreetEquityRecord[];
  result: {
    endedBy: 'fold' | 'showdown';
    pot: number;
    winners: number[];
    playerDelta: number;
    /** 내가 쇼다운까지 갔는가 */
    showdown: boolean;
    humanFoldStreet: Street | null;
    myHandName?: string;
    myDescription?: string;
  };
}

/** 회전된(나 = 0) 핸드 상태로 기록을 만든다. 공개되지 않은 남의 카드는 넣지 않는다 */
export function buildMultiHandRecord(args: {
  id: string;
  matchId: string;
  hand: MHandState;
  events: MEvent[];
  names: string[];
  startedAt: number;
  endedAt: number;
  equity?: StreetEquityRecord[];
}): MultiHandRecord {
  const h = args.hand;
  const r = h.result;
  if (!r) throw new Error('끝나지 않은 핸드는 기록하지 않는다');
  const shown = new Map(r.shown.map((x) => [x.seat, x]));
  const myShow = shown.get(0);
  const fold = h.log.find((a) => a.seat === 0 && a.kind === 'fold');
  return {
    kind: 'multi',
    id: args.id,
    matchId: args.matchId,
    handNo: h.handNo,
    startedAt: args.startedAt,
    endedAt: args.endedAt,
    engineVersion: MULTI_ENGINE_VERSION,
    n: h.n,
    names: args.names.slice(),
    button: h.button,
    blinds: { sb: h.sb, bb: h.bb, level: h.level },
    stacksStart: h.stacksStart.slice(),
    inHand: h.inHand.slice(),
    hole: h.hole.map((cards, s) => (s === 0 || shown.has(s) ? cards.map(cardToString) : [])),
    board: h.board.map(cardToString),
    startingHand: startingHandKey(h.hole[0]![0]!, h.hole[0]![1]!),
    preflopEquity: preflopEquityVsRandom(h.hole[0]!),
    events: args.events,
    actions: h.log.map((a) => ({ ...a })),
    equity: args.equity ?? [],
    result: {
      endedBy: r.endedBy,
      pot: r.pot,
      winners: r.winners.slice(),
      playerDelta: r.deltas[0]!,
      showdown: !!myShow,
      humanFoldStreet: fold ? fold.street : null,
      ...(myShow ? { myHandName: handName(myShow.score), myDescription: describeScore(myShow.score) } : {}),
    },
  };
}

/**
 * 코치용 덱 복원: 내 카드·보드·공개 카드는 제자리에, 모르는 남의 카드는 남은 카드로 채운다.
 * 남의 카드는 내 결정 시점의 상황(팟·베팅·합법 행동)에 영향을 주지 않으므로 평가에 충분하다.
 */
export function multiDeckFromRecord(rec: Pick<MultiHandRecord, 'n' | 'button' | 'inHand' | 'hole' | 'board'>): Card[] {
  const order: number[] = [];
  for (let k = 1; k <= rec.n; k++) {
    const s = (rec.button + k) % rec.n;
    if (rec.inHand[s]) order.push(s);
  }
  const known = rec.hole.map((h) => parseCards(h.join(' ')));
  const board = parseCards(rec.board.join(' '));
  const filler = remainingCards([...known.flat(), ...board]);
  const take = () => filler.shift()!;
  const deck: Card[] = [];
  for (const i of [0, 1]) for (const s of order) deck.push(known[s]?.[i] ?? take());
  deck.push(take(), board[0] ?? take(), board[1] ?? take(), board[2] ?? take(), take(), board[3] ?? take(), take(), board[4] ?? take());
  return [...deck, ...filler];
}

/** 통계용 공통 형태로 (승패는 "나 대 나머지": 혼자 이기면 승, 같이 나눠 가지면 찹) */
export function multiToStatHand(rec: MultiHandRecord): StatHand {
  const w = rec.result.winners;
  const winner = w.includes(0) ? (w.length === 1 ? 0 : 'split') : 1;
  return {
    id: rec.id,
    matchId: rec.matchId,
    startedAt: rec.startedAt,
    startingHand: rec.startingHand,
    preflopEquity: rec.preflopEquity,
    actions: rec.actions,
    result: { winner, playerDelta: rec.result.playerDelta, showdown: rec.result.showdown, humanFoldStreet: rec.result.humanFoldStreet },
  };
}
