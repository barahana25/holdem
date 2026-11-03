import type { Card } from '../engine/cards';
import type { Action, GameEvent, MatchConfig, Pair, PlayerView } from '../engine/game';
import type { HandRecord } from '../engine/records';

// 온라인 1대1 (D-034): 클라이언트 ↔ 서버 메시지. 서버만 덱을 들고, 각자에게는 자기 시점(좌석 0으로 재배치)만 보낸다.

/** 상대 홀카드 자리에 넣는 값. 화면은 뒷면만 그리므로 실제 카드는 알 수 없다 */
export const HIDDEN_CARD: Card = -1;

export const ONLINE_PORT = 5200;

export type ClientMessage =
  | { type: 'create'; name: string }
  | { type: 'join'; roomId: string; name: string }
  | { type: 'act'; action: Action }
  /** 다음 핸드(또는 재대결) 준비 */
  | { type: 'next' }
  | { type: 'leave' };

export type ServerMessage =
  | { type: 'room'; roomId: string; seat: 0 | 1; players: Pair<string | null> }
  | { type: 'matchStart'; matchId: string; seed: string; config: MatchConfig; opponent: string; stacks: Pair<number> }
  /** 이 클라이언트 시점(좌석 0)으로 재배치되고 상대 카드가 가려진 이벤트와, 행동할 차례면 시점 */
  | { type: 'events'; events: GameEvent[]; view: PlayerView | null }
  /** 핸드가 끝나면 양쪽 카드가 담긴 기록 (친선전 규칙: 경기 후 분석을 위해 공개) */
  | { type: 'handRecord'; record: HandRecord }
  | { type: 'waitingNext'; ready: Pair<boolean> }
  | { type: 'opponentLeft' }
  | { type: 'error'; message: string };
