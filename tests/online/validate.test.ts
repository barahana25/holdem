import { describe, expect, it } from 'vitest';
import { cleanName, parseClientMessage } from '../../server/validate';
import { DEFAULT_ROOM_SETTINGS } from '../../src/online/protocol';

const S = JSON.stringify(DEFAULT_ROOM_SETTINGS);
const S2 = JSON.stringify({ ...DEFAULT_ROOM_SETTINGS, showEquity: false });

describe('서버 입력 검증 (외부 공개)', () => {
  it('강퇴는 공개 참가자 ID만 받고 좌석 인덱스·토큰·잘못된 값은 거절한다', () => {
    expect(parseClientMessage('{"type":"kick","memberId":"0123456789abcdef"}')).toEqual({ type: 'kick', memberId: '0123456789abcdef' });
    for (const memberId of ['', 0, null, 'x'.repeat(16), 'a'.repeat(32), 'a'.repeat(17)]) {
      expect(parseClientMessage(JSON.stringify({ type: 'kick', memberId }))).toBeNull();
    }
    expect(parseClientMessage('{"type":"kick","index":1}')).toBeNull();
  });
  it('정상 메시지는 통과', () => {
    expect(parseClientMessage('{"type":"addBot","difficulty":"master"}')).toEqual({ type: 'addBot', difficulty: 'master' });
    expect(parseClientMessage(`{"type":"create","name":"철수","settings":${S2}}`)).toEqual({ type: 'create', name: '철수', settings: { ...DEFAULT_ROOM_SETTINGS, showEquity: false }, title: '철수의 방', password: null });
    expect(parseClientMessage(`{"type":"create","name":"철수","title":" 금요일 홀덤 ","password":"0427","settings":${S}}`)).toMatchObject({ title: '금요일 홀덤', password: '0427' });
    expect(parseClientMessage('{"type":"rooms"}')).toEqual({ type: 'rooms' });
    expect(parseClientMessage('{"type":"join","roomId":"AB2CD","name":"a","password":"1234"}')).toMatchObject({ password: '1234' });
    expect(parseClientMessage('{"type":"start"}')).toEqual({ type: 'start' });
    expect(parseClientMessage('{"type":"join","roomId":"ab2cd","name":"영희"}')).toEqual({ type: 'join', roomId: 'AB2CD', name: '영희', password: null });
    expect(parseClientMessage('{"type":"act","action":{"type":"raise","to":1500}}')).toEqual({ type: 'act', action: { type: 'raise', to: 1500 } });
    expect(parseClientMessage('{"type":"act","action":{"type":"fold","extra":1}}')).toEqual({ type: 'act', action: { type: 'fold' } });
    expect(parseClientMessage(`{"type":"settings","settings":${JSON.stringify({ ...DEFAULT_ROOM_SETTINGS, showCoach: false })}}`)).toEqual({ type: 'settings', settings: { ...DEFAULT_ROOM_SETTINGS, showCoach: false } });
    // 없앤 기능(리바이·캐시 게임 끝내기)의 메시지는 받지 않는다
    for (const t of ['rebuy', 'declineRebuy', 'endGame']) expect(parseClientMessage(`{"type":"${t}"}`)).toBeNull();
  });

  it('방 설정: 선택지에 없는 값·20BB 미만 시작 칩·인원 범위 밖은 거절', () => {
    const bad = [
      { startingStack: 12_345 }, { startingBB: 300 }, { blindHands: 5 }, { turnSeconds: 7 }, { maxPlayers: 11 }, { maxPlayers: 1 },
      { allowSpectators: 'yes' }, { startingStack: 10_000, startingBB: 1_000 },
    ];
    for (const b of bad) expect(parseClientMessage(`{"type":"settings","settings":${JSON.stringify({ ...DEFAULT_ROOM_SETTINGS, ...b })}}`), JSON.stringify(b)).toBeNull();
    expect(parseClientMessage(`{"type":"settings","settings":${JSON.stringify({ ...DEFAULT_ROOM_SETTINGS, turnSeconds: null, blindHands: null, maxPlayers: 2 })}}`)).not.toBeNull();
  });

  it('칩 선물 메시지: 좌석 0~9, 양의 정수 금액만', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'donate', seat: 2, amount: 500 }))).toEqual({ type: 'donate', seat: 2, amount: 500 });
    for (const bad of [{ seat: -1, amount: 1 }, { seat: 10, amount: 1 }, { seat: 1, amount: 0 }, { seat: 1, amount: 1.5 }, { seat: '1', amount: 5 }, { seat: 1, amount: '5' }]) {
      expect(parseClientMessage(JSON.stringify({ type: 'donate', ...bad }))).toBeNull();
    }
  });

  it('모양이 틀린 메시지는 거절', () => {
    for (const bad of [
      'not json',
      '[]',
      'null',
      '{"type":"hack"}',
      '{"type":"join","roomId":"../x","name":"a"}',
      '{"type":"join","roomId":"ABCDEF"}',
      '{"type":"act","action":{"type":"raise","to":"1000"}}',
      '{"type":"act","action":{"type":"raise","to":1.5}}',
      '{"type":"act","action":{"type":"raise","to":-5}}',
      '{"type":"act","action":{"type":"raise"}}',
      '{"type":"act","action":"fold"}',
      '{"type":"act"}',
      '{"type":"create","name":"a"}',
      `{"type":"create","name":"a","settings":${JSON.stringify({ ...DEFAULT_ROOM_SETTINGS, showEquity: 'yes' })}}`,
      '{"type":"next"}',
      `{"type":"create","name":"a","password":"12345","settings":${S}}`,
      `{"type":"create","name":"a","password":"abcd","settings":${S}}`,
      '{"type":"join","roomId":"AB2CD","name":"a","password":123}',
    ])
      expect(parseClientMessage(bad), bad).toBeNull();
  });

  it('이름: 제어 문자 제거, 16자 제한, 비면 손님', () => {
    expect(cleanName('  철수\u0000\n ')).toBe('철수');
    expect(cleanName('가'.repeat(30))).toHaveLength(16);
    expect(cleanName('')).toBe('손님');
    expect(cleanName(123)).toBe('손님');
  });
});
