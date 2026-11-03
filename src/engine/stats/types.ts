import type { ActionKind, Street } from '../game';

/**
 * 통계가 읽는 최소한의 핸드 정보 (D-037). 1대1 기록(HandRecord)은 그대로 이 모양을 만족하고,
 * 다인원 기록은 multiToStatHand로 바꿔 넣는다. 좌석 0 = 나.
 */
export interface StatHand {
  id: string;
  matchId: string;
  startedAt: number;
  startingHand: string;
  preflopEquity: number;
  actions: readonly { seat: number; street: Street; kind: ActionKind }[];
  result: {
    /** 0 = 내가 이김, 1 = 다른 사람이 이김, split = 나도 나눠 가짐 */
    winner: number | 'split';
    playerDelta: number;
    showdown: boolean;
    humanFoldStreet: Street | null;
  };
}
