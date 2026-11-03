import { describe, expect, it } from 'vitest';
import { cleanName, parseClientMessage } from '../../server/validate';

describe('서버 입력 검증 (외부 공개)', () => {
  it('정상 메시지는 통과', () => {
    expect(parseClientMessage('{"type":"create","name":"철수","settings":{"showEquity":false,"showCoach":true}}')).toEqual({ type: 'create', name: '철수', settings: { showEquity: false, showCoach: true }, title: '철수의 방', password: null });
    expect(parseClientMessage('{"type":"create","name":"철수","title":" 금요일 홀덤 ","password":"0427","settings":{"showEquity":true,"showCoach":true}}')).toMatchObject({ title: '금요일 홀덤', password: '0427' });
    expect(parseClientMessage('{"type":"rooms"}')).toEqual({ type: 'rooms' });
    expect(parseClientMessage('{"type":"join","roomId":"AB2CD","name":"a","password":"1234"}')).toMatchObject({ password: '1234' });
    expect(parseClientMessage('{"type":"start"}')).toEqual({ type: 'start' });
    expect(parseClientMessage('{"type":"join","roomId":"ab2cd","name":"영희"}')).toEqual({ type: 'join', roomId: 'AB2CD', name: '영희', password: null });
    expect(parseClientMessage('{"type":"act","action":{"type":"raise","to":1500}}')).toEqual({ type: 'act', action: { type: 'raise', to: 1500 } });
    expect(parseClientMessage('{"type":"act","action":{"type":"fold","extra":1}}')).toEqual({ type: 'act', action: { type: 'fold' } });
    expect(parseClientMessage('{"type":"settings","settings":{"showEquity":true,"showCoach":false}}')).toEqual({ type: 'settings', settings: { showEquity: true, showCoach: false } });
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
      '{"type":"create","name":"a","settings":{"showEquity":"yes","showCoach":true}}',
      '{"type":"next"}',
      '{"type":"create","name":"a","password":"12345","settings":{"showEquity":true,"showCoach":true}}',
      '{"type":"create","name":"a","password":"abcd","settings":{"showEquity":true,"showCoach":true}}',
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
