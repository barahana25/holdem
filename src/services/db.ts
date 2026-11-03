import Dexie, { type Table } from 'dexie';
import type { MultiHandRecord } from '../engine/multi';
import type { HandRecord, MatchRecord } from '../engine/records';

// IndexedDB 스키마 (D-015). ID는 UUID 문자열이라 여러 기기의 기록을 합쳐도 겹치지 않는다.

export class HoldemDB extends Dexie {
  matches!: Table<MatchRecord, string>;
  hands!: Table<HandRecord, string>;
  /** 다인원 온라인 핸드 (D-037) */
  multiHands!: Table<MultiHandRecord, string>;

  constructor(name = 'holdem-lab') {
    super(name);
    this.version(1).stores({
      matches: 'id, startedAt, endedAt, result',
      hands: 'id, matchId, startedAt, startingHand, [matchId+handNo]',
    });
    this.version(2).stores({
      multiHands: 'id, matchId, startedAt, [matchId+handNo]',
    });
  }
}

export const db = new HoldemDB();
