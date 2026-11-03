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
/** 연결이 끊겨도 이 시간 안에 돌아오면 같은 자리로 이어진다 (D-040) */
export const RECONNECT_GRACE_MS = 60_000;
/** 채팅 한 줄 최대 길이 */
export const CHAT_MAX = 120;
/** 칩 선물 간격 (연타 방지) */
export const DONATE_INTERVAL_MS = 1_000;
/** 반응 이모지 (정해진 것만 보낼 수 있다) */
/** 빠른 채팅 문구 (D-042). 일반 채팅으로 보낸다 */
export const QUICK_CHATS = ['안녕하세요! 👋', '멋진 수입니다! 👏', '잘 치셨어요!', '운이 좋았네요 😅', '다음 핸드 가요!', '잠시만요 ⏳', '굿 게임! 🤝', '올인 가요 🔥'] as const;
export const REACTIONS = ['👍', '😂', '😱', '🔥', '😭', '👏', '🤔', '😎'] as const;
export type Reaction = (typeof REACTIONS)[number];
export type BotDifficulty = 'easy' | 'normal' | 'hard';

/** 방장이 정하고 방 전체에 똑같이 적용된다 (한 사람만 승률을 보면 불공평하므로) */
/** 방 설정 (D-038 + D-042). 방장이 대기 중에 바꾸고 게임 내내 모두에게 똑같이 적용된다 */
export interface RoomSettings {
  showEquity: boolean;
  showCoach: boolean;
  /** 시작 칩 */
  startingStack: number;
  /** 시작 빅 블라인드 (SB는 절반). 레벨표는 여기서 기본 비율로 올라간다 */
  startingBB: number;
  /** 블라인드 상승 주기 (핸드). null = 상승 없음 */
  blindHands: number | null;
  /** 차례 제한 시간 (초). null = 무제한 (연결이 끊긴 사람만 30초) */
  turnSeconds: number | null;
  /** 토너먼트(칩 0 = 탈락) 또는 캐시 게임(방장이 끝낼 때까지, 리바이 무제한, 블라인드 고정) */
  mode: 'tournament' | 'cash';
  /** 토너먼트에서 한 사람이 다시 살 수 있는 횟수 (0~3) */
  rebuys: number;
  /** 게임 중에 들어와 관전할 수 있는가 */
  allowSpectators: boolean;
  /** 최대 인원 2~10 */
  maxPlayers: number;
  /** 런잇 트와이스 */
  runItTwice: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  showEquity: true, showCoach: true,
  startingStack: 50_000, startingBB: 500, blindHands: 10, turnSeconds: 30,
  mode: 'tournament', rebuys: 0, allowSpectators: true, maxPlayers: MAX_PLAYERS, runItTwice: false,
};
/** 설정 선택지 (화면·검증이 같이 쓴다) */
export const STACK_CHOICES = [10_000, 20_000, 50_000, 100_000] as const;
export const BB_CHOICES = [100, 200, 500, 1_000] as const;
export const BLIND_HANDS_CHOICES = [null, 10, 20, 30] as const;
export const TURN_CHOICES = [15, 30, 60, null] as const;
export const REBUY_CHOICES = [0, 1, 2, 3] as const;
/** 다시 살 사람을 기다리는 시간 (탈락자가 있고 활동 인원이 2명 미만일 때) */
export const REBUY_WAIT_MS = 20_000;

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
  /** 로그인 토큰 (계정, D-040). 없으면 손님 */
  | { type: 'auth'; token: string }
  /** 끊긴 뒤 다시 연결: 참가할 때 받은 토큰으로 같은 자리에 돌아간다 */
  | { type: 'resume'; roomId: string; token: string }
  | { type: 'chat'; text: string }
  | { type: 'react'; emoji: Reaction }
  /** 개인 설정: 쇼다운에서 진 패 자동 숨김 */
  | { type: 'prefs'; autoMuck: boolean }
  /** 핸드가 끝난 뒤 내 카드 보여주기 (폴드로 이겼을 때·머크했을 때) */
  | { type: 'show' }
  /** 방장: 빈자리에 AI 봇 */
  | { type: 'addBot'; difficulty: BotDifficulty }
  | { type: 'removeBot'; index: number }
  /** password: 숫자 4자리, 없으면 공개 방 */
  | { type: 'create'; name: string; settings: RoomSettings; title: string; password: string | null }
  | { type: 'join'; roomId: string; name: string; password: string | null }
  /** 방장: 대기 중 설정 변경 */
  | { type: 'settings'; settings: RoomSettings }
  /** 방장: 게임 시작 (끝난 뒤에는 재대결) */
  | { type: 'start' }
  | { type: 'act'; action: Action }
  /** 다시 사기·거절 (D-042) */
  | { type: 'rebuy' }
  | { type: 'declineRebuy' }
  /** 방장: 캐시 게임 끝내기 (핸드 중이면 이번 핸드 뒤에) */
  | { type: 'endGame' }
  /** 칩 선물 (D-041): seat = 내 시점의 좌석 */
  | { type: 'donate'; seat: number; amount: number }
  | { type: 'leave' };

export type ServerMessage =
  | { type: 'roomList'; rooms: RoomSummary[] }
  /**
   * 대기실 상태. you·host는 players 안의 위치.
   * playing 중에 들어온 사람은 seated = false (다음 게임부터 참가)
   */
  | {
      type: 'room';
      roomId: string;
      title: string;
      locked: boolean;
      you: number;
      host: number;
      players: string[];
      seated: boolean[];
      /** 연결이 끊겨 돌아오기를 기다리는 중이면 false */
      connected: boolean[];
      bots: boolean[];
      status: 'waiting' | 'playing' | 'ended';
      settings: RoomSettings;
    }
  /** 참가 확인 + 다시 연결용 토큰 (이 탭에만 보관) */
  | { type: 'joined'; roomId: string; token: string }
  /** 로그인 결과 (null = 손님) */
  | { type: 'authed'; user: { id: number; name: string } | null }
  /**
   * names·stacks는 나 = 0으로 회전된 좌석 순서. 관전자(spectator)는 회전 없이 실제 좌석 순서.
   * resumed: 다시 연결해서 받은 것 (이어서 진행)
   */
  | { type: 'matchStart'; matchId: string; seed: string; config: MatchConfig; names: string[]; stacks: number[]; settings: RoomSettings; spectator?: boolean; resumed?: boolean }
  | { type: 'events'; events: MEvent[]; view: MView | null }
  /** 지금 차례인 좌석(회전)과 제한 시각 (epoch ms). null이면 타이머 없음 */
  | { type: 'turn'; seat: number | null; deadline: number | null; ms?: number }
  /** 핸드가 끝나면 내가 본 것만 담긴 기록 */
  | { type: 'handRecord'; record: MultiHandRecord }
  | { type: 'playerLeft'; seat: number; name: string }
  /** seat: 받는 사람 시점의 좌석 (게임 중이 아니거나 관전자면 null) */
  | { type: 'chat'; from: string; seat: number | null; text: string; at: number }
  | { type: 'react'; from: string; seat: number | null; emoji: Reaction }
  /** 누군가 핸드가 끝난 뒤 카드를 보여줌 */
  | { type: 'shown'; seat: number; cards: Card[] }
  /** 새 업적 (로그인 사용자) */
  | { type: 'achievement'; key: string }
  | { type: 'error'; message: string };
