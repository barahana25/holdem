import { create } from 'zustand';
import { won } from '../ui/format';
import type { Card } from '../engine/cards';
import type { Action, MLegal } from '../engine/multi';
import type { MEvent, MultiHandRecord, MView } from '../engine/multi';
import type { MatchRecord } from '../engine/records';
import { SCHEMA_VERSION } from '../engine/records';
import { OnlineClient } from '../online/client';
import { type BotDifficulty, HIDDEN_CARD, type Reaction, type RoomSettings, type RoomSummary, type ServerMessage } from '../online/protocol';
import { abandonOpenMatches, saveMatch, saveMultiHand } from '../services/records';
import { applyMultiStep, expandMultiEvents, initialMultiVisual, multiSoundsForStep, multiStepDuration, type MVisualState, type MVisualStep } from '../ui/director/multiVisual';
import { playSound, playSounds } from '../ui/sound/player';
import { useAccount } from './accountStore';
import { useCoach } from './coachStore';
import { useOnlineEquity } from './equityStore';
import { scaled, useSettings } from './settingsStore';

// 온라인 방(2~10명) 진행 (D-037, D-040): 서버가 보낸 이벤트(나 = 좌석 0)를 연출 큐로 한 단계씩 보여준다.
// 엔진은 서버에만 있다. 이 스토어는 보여주기·내 행동 보내기·기록 저장·승률/코치 요청·채팅·다시 연결을 맡는다.

export type OnlinePhase = 'lobby' | 'waiting' | 'animating' | 'human' | 'others' | 'handOver' | 'matchOver';

export interface RoomState {
  roomId: string;
  title: string;
  locked: boolean;
  /** 이번 게임에 앉아 있는가 (게임 중에 들어오면 false — 관전하다 다음 게임부터) */
  seated: boolean[];
  connected: boolean[];
  bots: boolean[];
  you: number;
  host: number;
  players: string[];
  observers?: boolean[];
  memberIds: string[];
  status: 'waiting' | 'playing' | 'ended';
  settings: RoomSettings;
}

/** 행동 예약: 내 차례가 오면 조건이 맞을 때 자동으로 (안 맞으면 지우고 직접 고르게) */
export type PreAction = { kind: 'checkFold' } | { kind: 'check' } | { kind: 'callAny' } | { kind: 'call'; amount: number };

export function resolvePreAction(p: PreAction, legal: Omit<MLegal, 'seat'>): Action | null {
  switch (p.kind) {
    case 'checkFold':
      return legal.canCheck ? { type: 'check' } : { type: 'fold' };
    case 'check':
      return legal.canCheck ? { type: 'check' } : null;
    case 'callAny':
      return legal.canCheck ? { type: 'check' } : { type: 'call' };
    case 'call':
      return legal.canCall && legal.callAmount === p.amount ? { type: 'call' } : null;
  }
}

export interface ChatLine {
  id: number;
  from: string;
  /** 내 시점의 좌석 (게임 밖이면 null) */
  seat: number | null;
  text: string;
  at: number;
}

interface OnlineStore {
  /** 서버 연결 상태 (로비 목록을 받으려면 먼저 연결한다) */
  conn: 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';
  rooms: RoomSummary[];
  room: RoomState | null;
  /** 게임 중: 좌석 순서 이름 (0 = 나, 관전자는 실제 좌석 순서) */
  names: string[];
  /** 관전 중 (게임 중에 들어와 다음 게임을 기다림) */
  spectator: boolean;
  matchSettings: RoomSettings | null;
  visual: MVisualState;
  phase: OnlinePhase;
  view: MView | null;
  turn: { seat: number; deadline: number; ms: number } | null;
  preAction: PreAction | null;
  chat: ChatLine[];
  /** 좌석별 최근 반응 (말풍선) */
  reactions: Record<number, { emoji: Reaction; id: number }>;
  /** 좌석별 최근 채팅 (자리 위 말풍선, D-041) */
  bubbles: Record<number, { text: string; id: number }>;
  /** 새로 얻은 업적 (알림 후 비운다) */
  achievements: string[];
  /** 이번 핸드에 내가 카드를 보여줬는가 */
  shownSelf: boolean;
  error: string | null;
  notice: string | null;
  openLobby(): Promise<void>;
  create(name: string, settings: RoomSettings, title: string, password: string | null): void;
  join(roomId: string, name: string, password: string | null): void;
  takeSeat(): void;
  setSettings(settings: RoomSettings): void;
  start(): void;
  act(action: Action): void;
  setPreAction(p: PreAction | null): void;
  sendChat(text: string): void;
  react(emoji: Reaction): void;
  /** 칩 선물 (D-041): seat = 내 시점 좌석 */
  donate(seat: number, amount: number): void;
  /** 다시 사기·거절·캐시 게임 끝내기 (D-042) */
  show(): void;
  setAutoMuck(on: boolean): void;
  addBot(difficulty: BotDifficulty): void;
  removeBot(index: number): void;
  kick(memberId: string): void;
  /** 로그인·로그아웃 뒤 서버 인증을 다시 */
  reauth(): void;
  leave(): void;
}

const RESUME_KEY = 'holdem-resume';
const loadResume = (): { roomId: string; token: string } | null => {
  try {
    return JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? 'null') as { roomId: string; token: string } | null;
  } catch {
    return null;
  }
};
const saveResume = (v: { roomId: string; token: string } | null) => {
  try {
    if (v) sessionStorage.setItem(RESUME_KEY, JSON.stringify(v));
    else sessionStorage.removeItem(RESUME_KEY);
  } catch {
    /* 저장 못 하면 새로고침 뒤 이어하기만 안 된다 */
  }
};

let client: OnlineClient | null = null;
const queue: MVisualStep[] = [];
let pumping = false;
let generation = 0;
let matchRecord: MatchRecord | null = null;
let handDone = false;
let matchDone = false;
let chatId = 0;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const useOnline = create<OnlineStore>()((set, get) => {
  function enqueue(events: MEvent[]) {
    queue.push(...expandMultiEvents(events, { spectator: get().spectator }));
    void pump();
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    const gen = generation;
    if (get().phase !== 'human') set({ phase: 'animating' });
    while (queue.length) {
      const step = queue.shift()!;
      const prev = get().visual;
      const visual = applyMultiStep(prev, step);
      set({ visual });
      if (useSettings.getState().sound) playSounds(multiSoundsForStep(step, prev), useSettings.getState().voice);
      onStepShown(step, visual);
      const ms = scaled(multiStepDuration(step, visual), useSettings.getState().animSpeed);
      if (ms > 0) await sleep(ms);
      if (gen !== generation) return;
    }
    pumping = false;
    settlePhase();
  }

  /** 큐가 비면: 핸드가 끝났는가, 내 차례인가(예약이 있으면 바로 실행), 남의 차례인가 */
  function settlePhase() {
    if (matchDone) return set({ phase: 'matchOver' });
    if (handDone) return set({ phase: 'handOver' });
    const legal = get().view?.legal;
    if (legal) {
      const pre = get().preAction;
      if (pre) {
        const a = resolvePreAction(pre, legal);
        set({ preAction: null });
        if (a) {
          client?.send({ type: 'act', action: a });
          return set({ phase: 'others', view: null });
        }
      }
      if (get().phase !== 'human' && useSettings.getState().sound) playSound('turn');
      return set({ phase: 'human' });
    }
    set({ phase: 'others' });
  }

  /** 카드가 공개되는 순간 승률 계산 (방 설정에서 켰을 때만, 관전자는 제외) */
  function onStepShown(step: MVisualStep, v: MVisualState) {
    if (!get().matchSettings?.showEquity || get().spectator) return;
    if (step.kind !== 'revealMine' && step.kind !== 'revealBoard') return;
    const hero = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === 0).map((c) => c.card);
    if (hero.length !== 2 || hero.includes(HIDDEN_CARD)) return;
    const opponents = Math.max(1, Math.min(9, v.inHand.filter((x, s) => x && s !== 0 && !v.folded[s]).length));
    const eq = useOnlineEquity.getState();
    if (step.kind === 'revealMine') eq.reset(v.handNo, 'player');
    const iterations = Math.max(20_000, Math.round(useSettings.getState().mcIterations / opponents));
    eq.request({ handNo: v.handNo, street: v.street, mode: 'player', hero, villain: [], board: v.board, iterations, opponents });
  }

  async function saveRecord(rec: MultiHandRecord) {
    const eq = useOnlineEquity.getState();
    await eq.whenIdle();
    const equity = eq.handNo === rec.handNo ? eq.byStreet.map((p) => ({ street: p.street, win: p.win, tie: p.tie, lose: p.lose, n: p.n, exact: false })) : [];
    const record: MultiHandRecord = { ...rec, equity };
    useCoach.getState().reviewOne(record);
    const mr = matchRecord;
    try {
      await saveMultiHand(record);
      if (mr) {
        mr.handsPlayed = record.handNo;
        const award = [...record.events].reverse().find((e) => e.t === 'award');
        if (award && award.t === 'award') mr.finalStacks = [award.stacks[0]!, award.stacks.slice(1).reduce((a, b) => a + b, 0)];
        await saveMatch({ ...mr });
      }
    } catch (err) {
      console.error('기록 저장 실패', err);
    }
  }

  function finishMatchRecord(result: MatchRecord['result']) {
    const mr = matchRecord;
    if (!mr || mr.result !== 'in-progress') return;
    mr.result = result;
    mr.endedAt = Date.now();
    void saveMatch({ ...mr }).catch((err) => console.error('기록 저장 실패', err));
  }

  function resetTable(n: number, stacks: number[]) {
    generation++;
    queue.length = 0;
    pumping = false;
    handDone = false;
    matchDone = false;
    set({ visual: initialMultiVisual(n, stacks), view: null, turn: null, phase: 'animating', notice: null, preAction: null, shownSelf: false, reactions: {}, bubbles: {} });
  }

  function onMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'roomList':
        set({ rooms: msg.rooms });
        return;
      case 'authed':
        return;
      case 'joined':
        saveResume({ roomId: msg.roomId, token: msg.token });
        client?.send({ type: 'prefs', autoMuck: useSettings.getState().autoMuck });
        return;
      case 'room':
        set({
          room: {
            roomId: msg.roomId, title: msg.title, locked: msg.locked, seated: msg.seated, connected: msg.connected, bots: msg.bots,
            you: msg.you, host: msg.host, players: msg.players, observers: msg.observers, memberIds: msg.memberIds, status: msg.status, settings: msg.settings,
          },
          error: null,
        });
        if (get().phase === 'lobby') set({ phase: 'waiting' });
        // 관전하던 게임이 끝나면 대기방으로
        if (msg.status !== 'playing' && get().spectator) set({ spectator: false, phase: 'waiting' });
        return;
      case 'matchStart': {
        const sameMatch = msg.resumed && matchRecord?.id === msg.matchId;
        resetTable(msg.names.length, msg.stacks);
        set({ names: msg.names, matchSettings: msg.settings, spectator: !!msg.spectator });
        if (!msg.spectator && !sameMatch) {
          matchRecord = {
            id: msg.matchId, schemaVersion: SCHEMA_VERSION, startedAt: Date.now(), endedAt: null, seed: '',
            difficulty: 'human', opponentName: `${msg.names.length}인 테이블`, players: msg.names,
            config: msg.config, result: 'in-progress', handsPlayed: 0, finalStacks: [msg.stacks[0]!, msg.stacks.slice(1).reduce((a, b) => a + b, 0)],
          };
          void saveMatch({ ...matchRecord }).then(() => abandonOpenMatches(msg.matchId)).catch((err) => console.error('기록 저장 실패', err));
        }
        if (!msg.resumed) queue.push({ kind: 'shuffle' });
        return;
      }
      case 'events': {
        if (msg.events.some((e) => e.t === 'handStart')) {
          if (get().visual.handNo > 0) queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
          handDone = false;
          set({ preAction: null, shownSelf: false });
        }
        if (msg.events.some((e) => e.t === 'handEnd')) handDone = true;
        for (const e of msg.events) {
          if (e.t === 'matchEnd') matchDone = true;
          if (get().spectator) continue;
          if (e.t === 'playerOut' && e.seat === 0 && e.reason === 'busted') finishMatchRecord('loss');
          if (e.t === 'matchEnd') finishMatchRecord(e.winner === 0 ? 'win' : 'loss');
        }
        for (const e of msg.events) {
          if (e.t !== 'donate') continue;
          const names = get().names;
          set((s) => ({ chat: [...s.chat.slice(-99), { id: ++chatId, from: '💸', seat: null, text: `${names[e.from] ?? '?'} → ${names[e.to] ?? '?'} ${won(e.amount)}`, at: Date.now() }] }));
        }
        set({ view: msg.view });
        enqueue(msg.events);
        return;
      }
      case 'turn':
        set({ turn: msg.seat === null ? null : { seat: msg.seat, deadline: msg.deadline ?? 0, ms: msg.ms ?? 30_000 } });
        return;
      case 'handRecord':
        void saveRecord(msg.record);
        return;
      case 'shown':
        queue.push({ kind: 'show', seat: msg.seat, cards: msg.cards as Card[] });
        void pump();
        return;
      case 'chat': {
        const id = ++chatId;
        set((s) => ({ chat: [...s.chat.slice(-99), { id, from: msg.from, seat: msg.seat, text: msg.text, at: msg.at }] }));
        // 게임 중이면 그 사람 자리 위에 말풍선 (D-041)
        if (msg.seat !== null) {
          const seat = msg.seat;
          set((s) => ({ bubbles: { ...s.bubbles, [seat]: { text: msg.text, id } } }));
          setTimeout(() => set((s) => (s.bubbles[seat]?.id === id ? { bubbles: Object.fromEntries(Object.entries(s.bubbles).filter(([k]) => Number(k) !== seat)) } : {})), 4500);
        }
        return;
      }
      case 'react': {
        if (msg.seat === null) {
          set((s) => ({ chat: [...s.chat.slice(-99), { id: ++chatId, from: msg.from, seat: null, text: msg.emoji, at: Date.now() }] }));
          return;
        }
        const id = ++chatId;
        const seat = msg.seat;
        set((s) => ({ reactions: { ...s.reactions, [seat]: { emoji: msg.emoji, id } } }));
        setTimeout(() => set((s) => (s.reactions[seat]?.id === id ? { reactions: Object.fromEntries(Object.entries(s.reactions).filter(([k]) => Number(k) !== seat)) } : {})), 2600);
        return;
      }
      case 'achievement':
        set((s) => ({ achievements: [...s.achievements, msg.key] }));
        void useAccount.getState().refresh();
        return;
      case 'playerLeft':
        set({ notice: `${msg.name} 님이 나갔습니다` });
        return;
      case 'kicked':
        if (get().room?.roomId !== msg.roomId) return;
        clearRoom();
        set({ error: '방장에 의해 강퇴되었습니다.' });
        client?.send({ type: 'rooms' });
        return;
      case 'error':
        if (msg.message === '이어갈 방이 없습니다') {
          saveResume(null);
          set({ phase: 'lobby', room: null, spectator: false });
          client?.send({ type: 'rooms' });
          return;
        }
        set({ error: msg.message });
        return;
    }
  }

  function clearRoom() {
    finishMatchRecord('abandoned');
    matchRecord = null;
    saveResume(null);
    generation++;
    queue.length = 0;
    pumping = false;
    handDone = false;
    matchDone = false;
    set({ room: null, names: [], matchSettings: null, phase: 'lobby', view: null, turn: null, notice: null, error: null,
      spectator: false, chat: [], preAction: null, reactions: {}, bubbles: {}, shownSelf: false, visual: initialMultiVisual(2) });
  }

  /** 연결 직후·다시 연결된 직후: 인증 → (이어갈 방이 있으면) resume, 아니면 방 목록 */
  function greet() {
    const token = useAccount.getState().token;
    if (token) client?.send({ type: 'auth', token });
    const resume = loadResume();
    if (resume) client?.send({ type: 'resume', roomId: resume.roomId, token: resume.token });
    else client?.send({ type: 'rooms' });
  }

  async function ensureConnected() {
    if (client?.connected) return;
    set({ conn: 'connecting' });
    const c = new OnlineClient({
      onMessage,
      onReconnect: () => {
        set({ conn: 'open', notice: '다시 연결되었습니다' });
        greet();
      },
      onReconnecting: () => set({ conn: 'reconnecting', notice: '연결이 끊겼습니다. 다시 연결하는 중…' }),
      onGiveUp: (reason) => {
        if (client !== c) return;
        client = null;
        finishMatchRecord('abandoned');
        saveResume(null);
        set({ conn: 'closed', error: reason, phase: 'lobby', room: null, turn: null, view: null, rooms: [], spectator: false });
      },
    });
    client = c;
    try {
      await c.connect();
      set({ conn: 'open' });
    } catch (e) {
      client = null;
      set({ conn: 'closed' });
      throw e;
    }
  }

  return {
    conn: 'idle',
    rooms: [],
    room: null,
    names: [],
    spectator: false,
    matchSettings: null,
    visual: initialMultiVisual(2),
    phase: 'lobby',
    view: null,
    turn: null,
    preAction: null,
    chat: [],
    reactions: {},
    bubbles: {},
    achievements: [],
    shownSelf: false,
    error: null,
    notice: null,

    async openLobby() {
      const fresh = !client?.connected;
      await ensureConnected();
      if (fresh) greet();
      else client!.send({ type: 'rooms' });
    },
    create(name, settings, title, password) {
      set({ error: null, chat: [] });
      client?.send({ type: 'create', name, settings, title, password });
    },
    takeSeat() { client?.send({ type: 'takeSeat' }); },
    join(roomId, name, password) {
      set({ error: null, chat: [] });
      client?.send({ type: 'join', roomId, name, password });
    },
    setSettings: (settings) => client?.send({ type: 'settings', settings }),
    start: () => client?.send({ type: 'start' }),

    act(action) {
      if (get().phase !== 'human') return;
      client?.send({ type: 'act', action });
      set({ phase: 'others', view: null, preAction: null });
    },
    setPreAction: (p) => set({ preAction: p }),
    sendChat: (text) => client?.send({ type: 'chat', text }),
    react: (emoji) => client?.send({ type: 'react', emoji }),
    donate: (seat, amount) => client?.send({ type: 'donate', seat, amount }),
    show() {
      if (get().shownSelf) return;
      client?.send({ type: 'show' });
      set({ shownSelf: true });
    },
    setAutoMuck(on) {
      useSettings.getState().update({ autoMuck: on });
      client?.send({ type: 'prefs', autoMuck: on });
    },
    addBot: (difficulty) => client?.send({ type: 'addBot', difficulty }),
    removeBot: (index) => client?.send({ type: 'removeBot', index }),
    kick: (memberId) => client?.send({ type: 'kick', memberId }),
    reauth() {
      const token = useAccount.getState().token;
      if (token) client?.send({ type: 'auth', token });
    },

    /** 방에서 나와 로비(방 목록)로. 연결은 유지한다 */
    leave() {
      if (!client) return;
      client.send({ type: 'leave' });
      clearRoom();
    },
  };
});
