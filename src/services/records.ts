import Dexie from 'dexie';
import type { HandRecord, MatchRecord } from '../engine/records';
import { db as defaultDb, type HoldemDB } from './db';

// 기록 저장·조회. 테스트에서는 별도 DB 인스턴스를 넘긴다.

export const newId = (): string => crypto.randomUUID();

export async function saveMatch(match: MatchRecord, db: HoldemDB = defaultDb): Promise<void> {
  await db.matches.put(match);
}

export async function saveHand(hand: HandRecord, db: HoldemDB = defaultDb): Promise<void> {
  await db.hands.put(hand);
}

/** 진행 중으로 남아 있는 매치를 중도 포기로 표시 (새 게임 시작·앱 재시작 시) */
export async function abandonOpenMatches(exceptId: string | null, db: HoldemDB = defaultDb): Promise<void> {
  const open = await db.matches.where('result').equals('in-progress').toArray();
  await Promise.all(
    open.filter((m) => m.id !== exceptId).map((m) => db.matches.update(m.id, { result: 'abandoned', endedAt: m.endedAt ?? Date.now() })),
  );
}

export async function loadAll(db: HoldemDB = defaultDb): Promise<{ matches: MatchRecord[]; hands: HandRecord[] }> {
  const [matches, hands] = await Promise.all([db.matches.orderBy('startedAt').toArray(), db.hands.orderBy('startedAt').toArray()]);
  return { matches, hands };
}

export async function handsOfMatch(matchId: string, db: HoldemDB = defaultDb): Promise<HandRecord[]> {
  return db.hands.where('[matchId+handNo]').between([matchId, Dexie.minKey], [matchId, Dexie.maxKey]).toArray();
}

export async function clearAll(db: HoldemDB = defaultDb): Promise<void> {
  await db.transaction('rw', db.matches, db.hands, async () => {
    await db.matches.clear();
    await db.hands.clear();
  });
}

