import { create } from 'zustand';
import type { Action } from '../engine/game';
import type { MEvent, MultiHandRecord, MView } from '../engine/multi';
import type { MatchRecord } from '../engine/records';
import { SCHEMA_VERSION } from '../engine/records';
import { OnlineClient } from '../online/client';
import { HIDDEN_CARD, type RoomSettings, type RoomSummary, type ServerMessage } from '../online/protocol';
import { abandonOpenMatches, saveMatch, saveMultiHand } from '../services/records';
import { applyMultiStep, expandMultiEvents, initialMultiVisual, multiSoundsForStep, multiStepDuration, type MVisualState, type MVisualStep } from '../ui/director/multiVisual';
import { playSound, playSounds } from '../ui/sound/player';
import { useCoach } from './coachStore';
import { useOnlineEquity } from './equityStore';
import { scaled, useSettings } from './settingsStore';

// 온라인 방(2~10명) 진행 (D-037): 서버가 보낸 이벤트(나 = 좌석 0)를 연출 큐로 한 단계씩 보여준다.
// 엔진은 서버에만 있다. 이 스토어는 보여주기·내 행동 보내기·기록 저장·승률/코치 요청만 한다.

export type OnlinePhase = 'lobby' | 'waiting' | 'animating' | 'human' | 'others' | 'handOver' | 'matchOver';

export interface RoomState {
  roomId: string;
  title: string;
  locked: boolean;
  /** 이번 게임에 앉아 있는가 (게임 중에 들어오면 false — 다음 게임부터) */
  seated: boolean[];
  you: number;
  host: number;
  players: string[];
  status: 'waiting' | 'playing' | 'ended';
  settings: RoomSettings;
}

interface OnlineStore {
  /** 서버 연결 상태 (로비 목록을 받으려면 먼저 연결한다) */
  conn: 'idle' | 'connecting' | 'open' | 'closed';
  /** 공개 방 목록 */
  rooms: RoomSummary[];
  room: RoomState | null;
  /** 게임 중: 좌석 순서 이름 (0 = 나) */
  names: string[];
  /** 이번 게임에 적용 중인 설정 (시작할 때 고정) */
  matchSettings: RoomSettings | null;
  visual: MVisualState;
  phase: OnlinePhase;
  view: MView | null;
  turn: { seat: number; deadline: number } | null;
  error: string | null;
  notice: string | null;
  /** 로비 열기: 연결하고 방 목록을 구독한다 */
  openLobby(): Promise<void>;
  create(name: string, settings: RoomSettings, title: string, password: string | null): void;
  join(roomId: string, name: string, password: string | null): void;
  setSettings(settings: RoomSettings): void;
  start(): void;
  act(action: Action): void;
  leave(): void;
}

let client: OnlineClient | null = null;
const queue: MVisualStep[] = [];
let pumping = false;
let generation = 0;
let matchRecord: MatchRecord | null = null;
/** 마지막으로 받은 이벤트 기준: 핸드가 끝났는가 / 매치가 끝났는가 */
let handDone = false;
let matchDone = false;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const useOnline = create<OnlineStore>()((set, get) => {
  function enqueue(events: MEvent[]) {
    queue.push(...expandMultiEvents(events));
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
      if (useSettings.getState().sound) playSounds(multiSoundsForStep(step, prev));
      onStepShown(step, visual);
      const ms = scaled(multiStepDuration(step), useSettings.getState().animSpeed);
      if (ms > 0) await sleep(ms);
      if (gen !== generation) return;
    }
    pumping = false;
    settlePhase();
  }

  /** 큐가 비면: 핸드가 끝났는가, 내 차례인가, 남의 차례인가 */
  function settlePhase() {
    if (matchDone) return set({ phase: 'matchOver' });
    if (handDone) return set({ phase: 'handOver' });
    if (get().view?.legal) {
      if (get().phase !== 'human' && useSettings.getState().sound) playSound('turn');
      return set({ phase: 'human' });
    }
    set({ phase: 'others' });
  }

  /** 카드가 공개되는 순간 승률 계산 (방 설정에서 켰을 때만) */
  function onStepShown(step: MVisualStep, v: MVisualState) {
    if (!get().matchSettings?.showEquity) return;
    if (step.kind !== 'revealMine' && step.kind !== 'revealBoard') return;
    const hero = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === 0).map((c) => c.card);
    if (hero.length !== 2 || hero.includes(HIDDEN_CARD)) return;
    const opponents = Math.max(1, Math.min(9, v.inHand.filter((x, s) => x && s !== 0 && !v.folded[s]).length));
    const eq = useOnlineEquity.getState();
    if (step.kind === 'revealMine') eq.reset(v.handNo, 'player');
    // 다인원은 평가가 무거우므로 시행 수를 상대 수로 나눈다
    const iterations = Math.max(20_000, Math.round(useSettings.getState().mcIterations / opponents));
    eq.request({ handNo: v.handNo, street: v.street, mode: 'player', hero, villain: [], board: v.board, iterations, opponents });
  }

  async function saveRecord(rec: MultiHandRecord) {
    const eq = useOnlineEquity.getState();
    await eq.whenIdle();
    const equity = eq.handNo === rec.handNo ? eq.byStreet.map((p) => ({ street: p.street, win: p.win, tie: p.tie, lose: p.lose, n: p.n, exact: false })) : [];
    const record: MultiHandRecord = { ...rec, equity };
    // 코치는 항상 평가해 둔다 (방에서 꺼도 나중에 코치 탭에서 볼 수 있게). 패널 표시는 방 설정을 따른다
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
    set({ visual: initialMultiVisual(n, stacks), view: null, turn: null, phase: 'animating', notice: null });
  }

  function onMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'roomList':
        set({ rooms: msg.rooms });
        return;
      case 'room':
        set({
          room: { roomId: msg.roomId, title: msg.title, locked: msg.locked, seated: msg.seated, you: msg.you, host: msg.host, players: msg.players, status: msg.status, settings: msg.settings },
          error: null,
        });
        // 방에 들어왔으면 대기방으로 (게임 중에 들어온 사람도 — 다음 게임까지 대기방에서 기다린다)
        if (get().phase === 'lobby') set({ phase: 'waiting' });
        return;
      case 'matchStart': {
        resetTable(msg.names.length, msg.stacks);
        set({ names: msg.names, matchSettings: msg.settings });
        matchRecord = {
          id: msg.matchId, schemaVersion: SCHEMA_VERSION, startedAt: Date.now(), endedAt: null, seed: msg.seed,
          difficulty: 'human', opponentName: `${msg.names.length}인 테이블`, players: msg.names,
          config: msg.config, result: 'in-progress', handsPlayed: 0, finalStacks: [msg.stacks[0]!, msg.stacks.slice(1).reduce((a, b) => a + b, 0)],
        };
        void saveMatch({ ...matchRecord }).then(() => abandonOpenMatches(msg.matchId)).catch((err) => console.error('기록 저장 실패', err));
        queue.push({ kind: 'shuffle' });
        return;
      }
      case 'events': {
        if (msg.events.some((e) => e.t === 'handStart')) {
          if (get().visual.handNo > 0) queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
          handDone = false;
        }
        if (msg.events.some((e) => e.t === 'handEnd')) handDone = true;
        for (const e of msg.events) {
          if (e.t === 'playerOut' && e.seat === 0 && e.reason === 'busted') finishMatchRecord('loss');
          if (e.t === 'matchEnd') {
            matchDone = true;
            finishMatchRecord(e.winner === 0 ? 'win' : 'loss');
          }
        }
        set({ view: msg.view });
        // 내 차례가 왔는데 연출이 끝나 있으면 바로 버튼을 연다
        enqueue(msg.events);
        return;
      }
      case 'turn':
        set({ turn: msg.seat === null || msg.deadline === null ? null : { seat: msg.seat, deadline: msg.deadline } });
        return;
      case 'handRecord':
        void saveRecord(msg.record);
        return;
      case 'playerLeft':
        set({ notice: `${msg.name} 님이 나갔습니다` });
        return;
      case 'error':
        set({ error: msg.message });
        return;
    }
  }

  /** 한 번 연결해 두고 로비·방 모두에서 쓴다 */
  async function ensureConnected() {
    if (client?.connected) return;
    set({ conn: 'connecting' });
    const c = new OnlineClient(onMessage, (reason) => {
      if (client !== c) return;
      client = null;
      finishMatchRecord('abandoned');
      set({ conn: 'closed', error: reason, phase: 'lobby', room: null, turn: null, view: null, rooms: [] });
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
    matchSettings: null,
    visual: initialMultiVisual(2),
    phase: 'lobby',
    view: null,
    turn: null,
    error: null,
    notice: null,

    async openLobby() {
      await ensureConnected();
      client!.send({ type: 'rooms' });
    },
    create(name, settings, title, password) {
      set({ error: null });
      client?.send({ type: 'create', name, settings, title, password });
    },
    join(roomId, name, password) {
      set({ error: null });
      client?.send({ type: 'join', roomId, name, password });
    },
    setSettings: (settings) => client?.send({ type: 'settings', settings }),
    start: () => client?.send({ type: 'start' }),

    act(action) {
      if (get().phase !== 'human') return;
      client?.send({ type: 'act', action });
      set({ phase: 'others', view: null });
    },

    /** 방에서 나와 로비(방 목록)로. 연결은 유지한다 */
    leave() {
      if (!client) return;
      finishMatchRecord('abandoned');
      client.send({ type: 'leave' });
      generation++;
      queue.length = 0;
      pumping = false;
      set({ room: null, names: [], matchSettings: null, phase: 'lobby', view: null, turn: null, notice: null, visual: initialMultiVisual(2) });
    },
  };
});
