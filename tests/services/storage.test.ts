import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { HoldemDB } from '../../src/services/db';
import { exportAll, importData, validateImport } from '../../src/services/exportImport';
import { abandonOpenMatches, clearAll, handsOfMatch, loadAll, saveHand, saveMatch } from '../../src/services/records';
import { playRecorded } from '../engine/recordHelpers';

describe('IndexedDB 저장 (fake-indexeddb)', () => {
  it('저장 → 조회 → 매치별 핸드 순서', async () => {
    const db = new HoldemDB('t-save');
    const { hands, match } = playRecorded('s1', 20);
    await saveMatch(match, db);
    for (const h of [...hands].reverse()) await saveHand(h, db);
    const loaded = await loadAll(db);
    expect(loaded.matches).toHaveLength(1);
    expect(loaded.hands).toHaveLength(hands.length);
    const byMatch = await handsOfMatch(match.id, db);
    expect(byMatch.map((h) => h.handNo)).toEqual(hands.map((h) => h.handNo));
    await clearAll(db);
    expect((await loadAll(db)).hands).toHaveLength(0);
  });

  it('진행 중으로 남은 매치는 중도 포기로 바뀐다 (현재 매치 제외)', async () => {
    const db = new HoldemDB('t-abandon');
    const a = { ...playRecorded('a', 3).match, id: 'old', result: 'in-progress' as const };
    const b = { ...a, id: 'current' };
    await saveMatch(a, db);
    await saveMatch(b, db);
    await abandonOpenMatches('current', db);
    expect((await db.matches.get('old'))!.result).toBe('abandoned');
    expect((await db.matches.get('current'))!.result).toBe('in-progress');
  });

  it('내보내기 → 다른 DB로 가져오기 왕복, 두 번째 가져오기는 모두 건너뜀', async () => {
    const src = new HoldemDB('t-export');
    const { hands, match } = playRecorded('x1', 15);
    await saveMatch(match, src);
    for (const h of hands) await saveHand(h, src);
    const file = JSON.parse(JSON.stringify(await exportAll(src)));

    const dst = new HoldemDB('t-import');
    const r1 = await importData(file, dst);
    expect(r1).toMatchObject({ addedMatches: 1, addedHands: hands.length, skipped: 0, errors: [] });
    expect(await dst.hands.get(hands[0]!.id)).toEqual(hands[0]);
    const r2 = await importData(file, dst);
    expect(r2).toMatchObject({ addedMatches: 0, addedHands: 0, skipped: 1 + hands.length });
  });

  it('잘못된 파일과 잘못된 카드를 거부한다', () => {
    expect(validateImport({ foo: 1 }).file).toBeNull();
    expect(validateImport({ app: 'holdem-lab', schemaVersion: 99, matches: [], hands: [] }).errors[0]).toMatch(/버전/);
    const { hands, match } = playRecorded('bad', 2);
    const broken = { ...hands[0]!, hole: [['Xx', 'As'], ['Kd', 'Kc']] };
    const dup = { ...hands[0]!, id: 'dup', hole: [['As', 'As'], ['Kd', 'Kc']] };
    const v = validateImport({ app: 'holdem-lab', schemaVersion: 1, matches: [match], hands: [broken, dup, hands[1] ?? hands[0]] });
    expect(v.errors).toHaveLength(2);
    expect(v.file!.hands).toHaveLength(1);
  });
});
