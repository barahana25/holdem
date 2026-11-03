import type { MultiHandRecord } from '../engine/multi';
import { type HandRecord, type MatchRecord, SCHEMA_VERSION, validCards } from '../engine/records';
import { db as defaultDb, type HoldemDB } from './db';

// 전적 JSON 내보내기·가져오기. 가져오기는 형식을 검사하고, 이미 있는 ID는 건너뛴다.

export interface ExportFile {
  app: 'holdem-lab';
  schemaVersion: number;
  exportedAt: string;
  matches: MatchRecord[];
  hands: HandRecord[];
  /** 다인원 온라인 핸드 (없으면 빈 배열로 본다 — 예전 파일 호환) */
  multiHands?: MultiHandRecord[];
}

export async function exportAll(db: HoldemDB = defaultDb): Promise<ExportFile> {
  const [matches, hands, multiHands] = await Promise.all([db.matches.toArray(), db.hands.toArray(), db.multiHands.toArray()]);
  return { app: 'holdem-lab', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), matches, hands, multiHands };
}

export interface ImportReport {
  addedMatches: number;
  addedHands: number;
  skipped: number;
  errors: string[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isSeat = (x: unknown) => x === 0 || x === 1;

function checkMatch(m: unknown, i: number): string | null {
  if (!isObj(m)) return `matches[${i}]: 객체가 아님`;
  if (typeof m.id !== 'string' || !m.id) return `matches[${i}]: id 없음`;
  if (!isNum(m.startedAt)) return `matches[${i}]: startedAt 오류`;
  if (!['win', 'loss', 'abandoned', 'in-progress'].includes(m.result as string)) return `matches[${i}]: result 오류`;
  return null;
}

function checkHand(h: unknown, i: number): string | null {
  if (!isObj(h)) return `hands[${i}]: 객체가 아님`;
  if (typeof h.id !== 'string' || typeof h.matchId !== 'string') return `hands[${i}]: id/matchId 없음`;
  if (!isNum(h.handNo) || !isNum(h.startedAt)) return `hands[${i}]: handNo/startedAt 오류`;
  if (!isSeat(h.dealer)) return `hands[${i}]: dealer 오류`;
  if (!Array.isArray(h.hole) || h.hole.length !== 2 || !h.hole.every((x) => validCards(x) && x.length === 2)) return `hands[${i}]: 홀카드 오류`;
  if (!validCards(h.board) || (h.board as string[]).length > 5) return `hands[${i}]: 보드 오류`;
  const all = [...(h.hole as string[][]).flat(), ...(h.board as string[])];
  if (new Set(all).size !== all.length) return `hands[${i}]: 카드 중복`;
  if (!Array.isArray(h.events) || !Array.isArray(h.actions)) return `hands[${i}]: events/actions 없음`;
  const r = h.result;
  if (!isObj(r) || !isNum(r.playerDelta) || !(isSeat(r.winner) || r.winner === 'split')) return `hands[${i}]: result 오류`;
  return null;
}

function checkMultiHand(h: unknown, i: number): string | null {
  if (!isObj(h) || h.kind !== 'multi') return `multiHands[${i}]: 형식 오류`;
  if (typeof h.id !== 'string' || typeof h.matchId !== 'string') return `multiHands[${i}]: id/matchId 없음`;
  if (!isNum(h.handNo) || !isNum(h.startedAt) || !isNum(h.n) || (h.n as number) < 2 || (h.n as number) > 10) return `multiHands[${i}]: handNo/startedAt/n 오류`;
  if (!Array.isArray(h.hole) || h.hole.length !== h.n || !h.hole.every((x) => validCards(x) && (x.length === 0 || x.length === 2))) return `multiHands[${i}]: 홀카드 오류`;
  if (!validCards(h.board) || (h.board as string[]).length > 5) return `multiHands[${i}]: 보드 오류`;
  if (!Array.isArray(h.events) || !Array.isArray(h.actions) || !Array.isArray(h.inHand)) return `multiHands[${i}]: events/actions 없음`;
  const r = h.result;
  if (!isObj(r) || !isNum(r.playerDelta) || !Array.isArray(r.winners)) return `multiHands[${i}]: result 오류`;
  return null;
}

export function validateImport(json: unknown): { file: ExportFile | null; errors: string[] } {
  if (!isObj(json) || json.app !== 'holdem-lab') return { file: null, errors: ['Hold\'em Lab 내보내기 파일이 아닙니다'] };
  if (json.schemaVersion !== SCHEMA_VERSION) return { file: null, errors: [`지원하지 않는 버전: ${String(json.schemaVersion)}`] };
  if (!Array.isArray(json.matches) || !Array.isArray(json.hands)) return { file: null, errors: ['matches/hands 배열이 없습니다'] };
  const errors: string[] = [];
  const matches = (json.matches as unknown[]).filter((m, i) => {
    const e = checkMatch(m, i);
    if (e) errors.push(e);
    return !e;
  }) as MatchRecord[];
  const hands = (json.hands as unknown[]).filter((h, i) => {
    const e = checkHand(h, i);
    if (e) errors.push(e);
    return !e;
  }) as HandRecord[];
  const multiHands = (Array.isArray(json.multiHands) ? (json.multiHands as unknown[]) : []).filter((h, i) => {
    const e = checkMultiHand(h, i);
    if (e) errors.push(e);
    return !e;
  }) as MultiHandRecord[];
  return { file: { app: 'holdem-lab', schemaVersion: SCHEMA_VERSION, exportedAt: String(json.exportedAt ?? ''), matches, hands, multiHands }, errors };
}

export async function importData(json: unknown, db: HoldemDB = defaultDb): Promise<ImportReport> {
  const { file, errors } = validateImport(json);
  if (!file) return { addedMatches: 0, addedHands: 0, skipped: 0, errors };
  let skipped = 0;
  let addedMatches = 0;
  let addedHands = 0;
  await db.transaction('rw', db.matches, db.hands, db.multiHands, async () => {
    const existingM = new Set(await db.matches.toCollection().primaryKeys());
    const existingH = new Set(await db.hands.toCollection().primaryKeys());
    const existingMH = new Set(await db.multiHands.toCollection().primaryKeys());
    const newM = file.matches.filter((m) => !existingM.has(m.id));
    const newH = file.hands.filter((h) => !existingH.has(h.id));
    const multi = file.multiHands ?? [];
    const newMH = multi.filter((h) => !existingMH.has(h.id));
    skipped = file.matches.length - newM.length + (file.hands.length - newH.length) + (multi.length - newMH.length);
    await db.matches.bulkAdd(newM);
    await db.hands.bulkAdd(newH);
    await db.multiHands.bulkAdd(newMH);
    addedMatches = newM.length;
    addedHands = newH.length + newMH.length;
  });
  return { addedMatches, addedHands, skipped, errors };
}
