import type { Card } from '../cards';
import { getLegalActions } from './rules';
import type { LegalActions, LoggedAction, MatchState, Pair, Seat, Street } from './types';

/**
 * 한 플레이어가 볼 수 있는 정보만 담은 시점 (D-014)
 * 상대 홀카드 필드가 아예 없으므로 AI가 구조적으로 상대 패를 볼 수 없다.
 * (덱 순서·시드도 넣지 않는다 — 남은 카드를 예측할 수 있기 때문)
 */
export interface PlayerView {
  seat: Seat;
  handNo: number;
  street: Street;
  dealer: Seat;
  sb: number;
  bb: number;
  hole: Card[];
  board: Card[];
  stacks: Pair<number>;
  bets: Pair<number>;
  pot: number;
  toAct: Seat | null;
  log: LoggedAction[];
  legal: LegalActions | null;
  startingStack: number;
}

export function toPlayerView(match: MatchState, seat: Seat): PlayerView {
  const h = match.hand;
  if (!h) throw new Error('진행 중인 핸드가 없다');
  return {
    seat,
    handNo: h.handNo,
    street: h.street,
    dealer: h.dealer,
    sb: h.sb,
    bb: h.bb,
    hole: h.hole[seat].slice(),
    board: h.board.slice(),
    stacks: [...h.stacks],
    bets: [...h.bets],
    pot: h.pot,
    toAct: h.toAct,
    log: h.log.map((e) => ({ ...e })),
    legal: h.toAct === seat && !h.result ? getLegalActions(h) : null,
    startingStack: match.config.startingStack,
  };
}
