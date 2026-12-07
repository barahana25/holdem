/// <reference lib="dom" />
/// <reference types="vite/client" />
// Browser-store types are required; browser services are mocked below.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientEvents } from '../../src/online/client';
import type { ClientMessage, ServerMessage } from '../../src/online/protocol';
import { DEFAULT_ROOM_SETTINGS } from '../../src/online/protocol';
import { createMultiMatch, startMultiHand, toMultiView } from '../../src/engine/multi';

const io = vi.hoisted(() => ({ events: null as ClientEvents | null, sent: [] as ClientMessage[] }));
vi.mock('../../src/online/client', () => ({ OnlineClient: class {
  connected = true;
  constructor(events: ClientEvents) { io.events = events; }
  async connect() {}
  send(message: ClientMessage) { io.sent.push(message); }
} }));
vi.mock('../../src/services/records', () => ({
  saveMatch: vi.fn(async () => {}), saveMultiHand: vi.fn(async () => {}), abandonOpenMatches: vi.fn(async () => {}),
}));
vi.mock('../../src/store/accountStore', () => ({ useAccount: { getState: () => ({ token: null, refresh: async () => {} }) } }));
vi.mock('../../src/store/coachStore', () => ({ useCoach: { getState: () => ({ reviewOne: () => {} }) } }));
vi.mock('../../src/store/equityStore', () => ({ useOnlineEquity: { getState: () => ({ whenIdle: async () => {}, handNo: 0, byStreet: [] }) } }));
vi.mock('../../src/store/settingsStore', () => ({ useSettings: { getState: () => ({ sound: false, autoMuck: true, animSpeed: 'normal' }) }, scaled: () => 1000 }));
vi.mock('../../src/ui/sound/player', () => ({ playSound: () => {}, playSounds: () => {} }));

import { useOnline } from '../../src/store/onlineStore';
import { saveMatch } from '../../src/services/records';

const emit = (message: ServerMessage) => io.events!.onMessage(message);
const config = { startingStack: 1000, blindLevels: [[10, 20]] as [number, number][], handsPerLevel: null };

beforeEach(async () => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  useOnline.getState().leave();
  io.sent = [];
  vi.mocked(saveMatch).mockClear();
  await useOnline.getState().openLobby();
  emit({ type: 'joined', roomId: 'KICK1', token: 'a'.repeat(32) });
  emit({ type: 'room', roomId: 'KICK1', title: 'test', locked: false, you: 1, host: 0,
    players: ['host', 'me'], memberIds: ['1'.repeat(16), '2'.repeat(16)], seated: [true, true], connected: [true, true], bots: [false, false],
    status: 'waiting', settings: DEFAULT_ROOM_SETTINGS });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('강퇴 클라이언트 처리', () => {
  it('로비로 이동하고 토큰을 삭제해 재연결 시 강퇴된 방을 복원하지 않는다', () => {
    emit({ type: 'kicked', roomId: 'KICK1' });
    expect(useOnline.getState()).toMatchObject({ room: null, phase: 'lobby', error: '방장에 의해 강퇴되었습니다.', view: null, turn: null });
    expect(sessionStorage.getItem('holdem-resume')).toBeNull();
    io.sent = [];
    io.events!.onReconnect();
    expect(io.sent).toEqual([{ type: 'rooms' }]);
  });

  it('예약 행동과 애니메이션을 취소하고 진행 기록을 중도 종료 처리한다', async () => {
    emit({ type: 'matchStart', matchId: 'kick-match', config, names: ['me', 'host'], stacks: [1000, 1000], settings: { ...DEFAULT_ROOM_SETTINGS, showEquity: false } });
    const started = startMultiHand(createMultiMatch(config, 'kick-animation', 2));
    emit({ type: 'events', events: started.events, view: toMultiView(started.state, 0) });
    useOnline.setState({ preAction: { kind: 'callAny' }, turn: { seat: 0, deadline: 123, ms: 1000 } });
    emit({ type: 'kicked', roomId: 'KICK1' });
    io.sent = [];
    await vi.runAllTimersAsync();
    expect(useOnline.getState()).toMatchObject({ phase: 'lobby', room: null, preAction: null, turn: null, names: [], chat: [] });
    expect(io.sent.some((m) => m.type === 'act')).toBe(false);
    expect(vi.mocked(saveMatch).mock.calls.some(([record]) => record.result === 'abandoned')).toBe(true);
  });

  it('다른 방의 오래된 강퇴 알림을 무시하고 ID로 강퇴 요청을 보낸다', () => {
    emit({ type: 'kicked', roomId: 'OTHER' });
    expect(useOnline.getState().room?.roomId).toBe('KICK1');
    useOnline.getState().kick('1'.repeat(16));
    expect(io.sent.at(-1)).toEqual({ type: 'kick', memberId: '1'.repeat(16) });
  });
});
