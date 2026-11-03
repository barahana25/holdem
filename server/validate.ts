import type { Action } from '../src/engine/game';
import type { ClientMessage, RoomSettings } from '../src/online/protocol';

// 외부 공개용 입력 검증 (D-035). 클라이언트가 보낸 JSON은 믿지 않는다 — 모양이 맞는 메시지만 통과시킨다.

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function cleanName(x: unknown): string {
  // 제어 문자 제거, 16자 제한, 비면 '손님'
  const s = typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) : '';
  return s || '손님';
}

function parseAction(x: unknown): Action | null {
  if (!isObj(x)) return null;
  switch (x.type) {
    case 'fold':
    case 'check':
    case 'call':
    case 'allin':
      return { type: x.type };
    case 'raise':
      return typeof x.to === 'number' && Number.isSafeInteger(x.to) && x.to > 0 ? { type: 'raise', to: x.to } : null;
    default:
      return null;
  }
}

function parseSettings(x: unknown): RoomSettings | null {
  if (!isObj(x) || typeof x.showEquity !== 'boolean' || typeof x.showCoach !== 'boolean') return null;
  return { showEquity: x.showEquity, showCoach: x.showCoach };
}

/** 방 제목: 제어 문자 제거, 24자 제한 */
export function cleanTitle(x: unknown, fallback: string): string {
  const s = typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) : '';
  return s || fallback;
}

/** 비밀번호: 없음(null) 또는 숫자 4자리. 그 밖의 값은 잘못된 메시지 */
function parsePassword(x: unknown): string | null | undefined {
  if (x === null || x === undefined || x === '') return null;
  return typeof x === 'string' && /^\d{4}$/.test(x) ? x : undefined;
}

/** 문자열 → 검증된 메시지. 모양이 틀리면 null */
export function parseClientMessage(raw: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  switch (m.type) {
    case 'rooms':
      return { type: 'rooms' };
    case 'create': {
      const settings = parseSettings(m.settings);
      const password = parsePassword(m.password);
      if (!settings || password === undefined) return null;
      const name = cleanName(m.name);
      return { type: 'create', name, settings, title: cleanTitle(m.title, `${name}의 방`), password };
    }
    case 'settings': {
      const settings = parseSettings(m.settings);
      return settings ? { type: 'settings', settings } : null;
    }
    case 'start':
      return { type: 'start' };
    case 'join':
    {
      const password = parsePassword(m.password);
      return typeof m.roomId === 'string' && /^[A-Za-z0-9]{5}$/.test(m.roomId) && password !== undefined
        ? { type: 'join', roomId: m.roomId.toUpperCase(), name: cleanName(m.name), password }
        : null;
    }
    case 'act': {
      const action = parseAction(m.action);
      return action ? { type: 'act', action } : null;
    }
    case 'leave':
      return { type: 'leave' };
    default:
      return null;
  }
}
