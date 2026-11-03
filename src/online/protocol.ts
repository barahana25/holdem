import type { Card } from '../engine/cards';
import type { Action, MatchConfig } from '../engine/game';
import type { MEvent, MultiHandRecord, MView } from '../engine/multi';

// 온라인 방 (D-034 → D-037: 2~10명). 서버만 덱을 들고, 각자에게는 자기 시점(나 = 좌석 0으로 회전)만 보낸다.

/** 남의 홀카드 자리에 넣는 값. 화면은 뒷면만 그리므로 실제 카드는 알 수 없다 */
export const HIDDEN_CARD: Card = -1;

export const ONLINE_PORT = 5200;
export const MAX_PLAYERS = 10;
/** 한 차례 제한 시간 (넘으면 체크, 체크할 수 없으면 폴드) */
export const TURN_MS = 30_000;
/** 핸드가 끝나고 다음 핸드까지 (쇼다운 연출을 볼 시간) */
export const NEXT_HAND_MS = 7_000;

/** 방장이 정하고 방 전체에 똑같이 적용된다 (한 사람만 승률을 보면 불공평하므로) */
export interface RoomSettings {
  showEquity: boolean;
  showCoach: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = { showEquity: true, showCoach: true };

/** 비밀번호 방: 1분 안에 이만큼 틀리면 1분간 입장을 막는다 (4자리는 1만 가지뿐이라 대입 공격을 늦춘다) */
export const PASSWORD_MAX_FAILS = 5;
export const PASSWORD_LOCK_MS = 60_000;

/** 공개 방 목록의 한 줄 (비밀번호는 절대 담지 않는다) */
export interface RoomSummary {
  id: string;
  title: string;
  host: string;
  players: number;
  max: number;
  status: 'waiting' | 'playing' | 'ended';
  locked: boolean;
  settings: RoomSettings;
}

export type ClientMessage =
  /** 공개 방 목록 구독 (방에 들어가 있지 않은 동안 바뀔 때마다 받는다) */
  | { type: 'rooms' }
  /** password: 숫자 4자리, 없으면 공개 방 */
  | { type: 'create'; name: string; settings: RoomSettings; title: string; password: string | null }
  | { type: 'join'; roomId: string; name: string; password: string | null }
  /** 방장: 대기 중 설정 변경 */
  | { type: 'settings'; settings: RoomSettings }
  /** 방장: 게임 시작 (끝난 뒤에는 재대결) */
  | { type: 'start' }
  | { type: 'act'; action: Action }
  | { type: 'leave' };

export type ServerMessage =
  | { type: 'roomList'; rooms: RoomSummary[] }
  /**
   * 대기실 상태. you·host는 players 안의 위치.
   * playing 중에 들어온 사람은 seated = false (다음 게임부터 참가)
   */
  | { type: 'room'; roomId: string; title: string; locked: boolean; you: number; host: number; players: string[]; seated: boolean[]; status: 'waiting' | 'playing' | 'ended'; settings: RoomSettings }
  /** names·stacks는 나 = 0으로 회전된 좌석 순서 */
  | { type: 'matchStart'; matchId: string; seed: string; config: MatchConfig; names: string[]; stacks: number[]; settings: RoomSettings }
  | { type: 'events'; events: MEvent[]; view: MView | null }
  /** 지금 차례인 좌석(회전)과 제한 시각 (epoch ms). null이면 타이머 없음 */
  | { type: 'turn'; seat: number | null; deadline: number | null }
  /** 핸드가 끝나면 내가 본 것만 담긴 기록 */
  | { type: 'handRecord'; record: MultiHandRecord }
  | { type: 'playerLeft'; seat: number; name: string }
  | { type: 'error'; message: string };
