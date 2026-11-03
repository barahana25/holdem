import { create } from 'zustand';
import { type AIPlayer, createAI, type Rationale } from '../engine/ai';
import type { Card } from '../engine/cards';
import {
  type Action,
  applyAction,
  createMatch,
  type GameEvent,
  type MatchState,
  type Pair,
  type PlayerView,
  type Seat,
  startHand,
  toPlayerView,
} from '../engine/game';
import { buildHandRecord, type HandRecord, type MatchRecord, SCHEMA_VERSION } from '../engine/records';
import { randomSeed } from '../engine/rng';
import { OnlineClient } from '../online/client';
import type { ServerMessage } from '../online/protocol';
import { abandonOpenMatches, newId, saveHand, saveMatch } from '../services/records';
import { applyStep, expandEvents, initialVisual, stepDuration, type VisualState, type VisualStep } from '../ui/director/visual';
import { playSound, playSounds } from '../ui/sound/player';
import { soundsForStep } from '../ui/sound/sounds';
import { useCoach } from './coachStore';
import { useEquity, whenEquityIdle } from './equityStore';
import { matchConfigFrom, scaled, useSettings } from './settingsStore';

// 게임 진행 + 연출 큐
// 엔진 이벤트 → 연출 단계(VisualStep) 큐 → 한 단계씩 화면 상태(visual)에 반영하며 기다린다.
// 큐가 비면 다음 차례(사람 입력 대기 / AI 생각 / 핸드 종료)를 정한다.
// 온라인(D-034)에서는 엔진이 서버에 있고, 이 스토어는 서버가 보낸 이벤트(내 시점, 좌석 0)를 같은 큐로 연출한다.

export type Phase = 'idle' | 'animating' | 'human' | 'ai' | 'handOver' | 'matchOver';

export interface OnlineState {
  roomId: string;
  seat: Seat;
  players: Pair<string | null>;
  opponent: string;
  status: 'waiting' | 'playing' | 'ended';
  /** 다음 핸드 준비 [나, 상대] */
  ready: Pair<boolean>;
  error: string | null;
}

interface GameStore {
  match: MatchState | null;
  visual: VisualState;
  phase: Phase;
  thinking: Seat | null;
  /** 이번 핸드에서 AI가 내린 결정의 근거 (디버그 패널) */
  aiDecisions: Rationale[];
  /** 온라인 대전 중이면 방 상태 */
  online: OnlineState | null;
  /** 온라인: 서버가 보낸 내 시점 (행동할 차례일 때만 legal이 있다) */
  onlineView: PlayerView | null;
  newMatch(seed?: string): void;
  act(action: Action): void;
  nextHand(): void;
  onlineCreate(name: string): Promise<void>;
  onlineJoin(roomId: string, name: string): Promise<void>;
  onlineLeave(): void;
}

const queue: VisualStep[] = [];
let pumping = false;
/** 새 매치를 시작하면 이전 매치의 대기 중인 타이머를 무효화한다 */
let generation = 0;
let autoNextTimer: ReturnType<typeof setTimeout> | undefined;
let ai: AIPlayer | null = null;
// 기록용: 현재 매치와 진행 중인 핸드의 엔진 이벤트
let matchRecord: MatchRecord | null = null;
let handEvents: GameEvent[] = [];
let handStartedAt = 0;
let observedHand = 0;
// 온라인
let client: OnlineClient | null = null;
let onlineHandDone = false;
let onlineMatchWinner: Seat | null = null;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const speed = () => useSettings.getState().animSpeed;

export const useGame = create<GameStore>()((set, get) => {
  function enqueue(events: GameEvent[]) {
    handEvents.push(...events);
    // 온라인에서는 상대 카드가 가려져 있으므로(HIDDEN_CARD) 관전 모드라도 뒤집지 않는다
    const revealOpponent = !get().online && useSettings.getState().equityMode === 'spectator';
    queue.push(...expandEvents(events, { revealOpponent }));
    void pump();
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    const gen = generation;
    set({ phase: 'animating' });
    while (queue.length) {
      const step = queue.shift()!;
      const prev = get().visual;
      const visual = applyStep(prev, step);
      set({ visual });
      if (useSettings.getState().sound) playSounds(soundsForStep(step, prev, visual));
      onStepShown(step, visual);
      const ms = scaled(stepDuration(step), speed());
      if (ms > 0) await sleep(ms);
      // 그 사이 새 매치가 시작됐으면 이 루프는 조용히 끝낸다 (pumping은 새 루프가 쓰고 있다)
      if (gen !== generation) return;
    }
    pumping = false;
    decideNext(gen);
  }

  /** 화면에 카드가 공개된 시점에 그 스트리트의 승률 계산을 요청한다 */
  function onStepShown(step: VisualStep, v: VisualState) {
    const isDealDone = step.kind === 'revealHole' && step.seat === 0;
    if (!isDealDone && step.kind !== 'revealBoard') return;
    const settings = useSettings.getState();
    // 온라인은 상대 카드를 모르므로 항상 플레이어 시점
    const mode = get().online ? 'player' : settings.equityMode;
    const hole = (seat: Seat): Card[] =>
      v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === seat).map((c) => c.card);
    if (isDealDone) useEquity.getState().reset(v.handNo, mode);
    useEquity.getState().request({
      handNo: v.handNo,
      street: v.street,
      mode,
      hero: hole(0),
      villain: hole(1),
      board: v.board,
      iterations: settings.mcIterations,
    });
  }

  function decideNext(gen: number) {
    if (get().online) return decideNextOnline();
    const m = get().match;
    if (!m?.hand) return set({ phase: 'idle' });
    const h = m.hand;
    if (h.result) {
      // AI는 끝난 핸드의 행동 기록(공개 정보)으로 상대 성향을 갱신한다
      if (observedHand !== h.handNo) {
        observedHand = h.handNo;
        ai?.observe(h.log, 1);
        void recordHand(m, get().aiDecisions);
      }
      if (m.winner !== null) return set({ phase: 'matchOver', thinking: null });
      set({ phase: 'handOver', thinking: null });
      if (useSettings.getState().autoNextHand) {
        clearTimeout(autoNextTimer);
        autoNextTimer = setTimeout(() => gen === generation && get().phase === 'handOver' && get().nextHand(), 2500);
      }
      return;
    }
    if (h.toAct === 0) {
      if (useSettings.getState().sound) playSound('turn');
      return set({ phase: 'human', thinking: null });
    }
    if (h.toAct === 1) void aiTurn(gen);
  }

  function decideNextOnline() {
    const o = get().online!;
    if (o.status !== 'playing') return set({ phase: 'idle', thinking: null });
    if (onlineHandDone) return set({ phase: onlineMatchWinner !== null ? 'matchOver' : 'handOver', thinking: null });
    if (get().onlineView?.legal) {
      if (useSettings.getState().sound) playSound('turn');
      return set({ phase: 'human', thinking: null });
    }
    // 상대 차례: 서버 이벤트를 기다린다
    set({ phase: 'ai', thinking: 1 });
  }

  /** 끝난 핸드를 저장하고 매치 기록을 갱신한다 */
  async function recordHand(m: MatchState, aiDecisions: GameStore['aiDecisions']) {
    const mr = matchRecord;
    const h = m.hand!;
    if (!mr) return;
    const events = handEvents.slice();
    const startedAt = handStartedAt;
    const equity = await equityOfHand(h.handNo);
    const record = buildHandRecord({ id: newId(), matchId: mr.id, hand: h, events, startedAt, endedAt: Date.now(), equity, aiDecisions });
    // 코치: 사람이 알 수 있던 정보만으로 결정을 평가한다 (Worker, D-028)
    useCoach.getState().reviewOne(record);
    mr.handsPlayed = h.handNo;
    mr.finalStacks = [...m.stacks];
    if (m.winner !== null) {
      mr.result = m.winner === 0 ? 'win' : 'loss';
      mr.endedAt = Date.now();
    }
    try {
      await saveHand(record);
      await saveMatch({ ...mr });
    } catch (err) {
      console.error('기록 저장 실패', err);
    }
  }

  /** 화면에서 계산된 스트리트별 승률 (계산이 끝날 때까지 기다린다) */
  async function equityOfHand(handNo: number): Promise<HandRecord['equity']> {
    await whenEquityIdle();
    const eq = useEquity.getState();
    return eq.handNo === handNo
      ? eq.byStreet.map((p) => ({ street: p.street, win: p.win, tie: p.tie, lose: p.lose, n: p.n, exact: p.exhaustive }))
      : [];
  }

  function beginHandRecording() {
    handEvents = [];
    handStartedAt = Date.now();
  }

  async function aiTurn(gen: number) {
    set({ phase: 'ai', thinking: 1 });
    const m = get().match!;
    const decision = ai!.decide(toPlayerView(m, 1));
    // 즉시 행동하면 부자연스럽다. 결정이 뚜렷하면 빨리, 애매하면(선택 확률이 고르면) 오래 생각한다
    const top = Math.max(...decision.rationale.candidates.map((c) => c.prob), 0);
    const think = 450 + (1 - top) * 1400 + Math.random() * 300;
    await sleep(Math.max(scaled(think, speed()), 120));
    if (gen !== generation) return;
    const r = applyAction(m, 1, decision.action);
    set({ match: r.state, thinking: null, aiDecisions: [...get().aiDecisions, decision.rationale] });
    enqueue(r.events);
  }

  // ── 온라인 ──
  function resetTable(stacks: Pair<number>) {
    generation++;
    queue.length = 0;
    pumping = false;
    clearTimeout(autoNextTimer);
    set({ match: null, visual: initialVisual(stacks), phase: 'animating', thinking: null, aiDecisions: [], onlineView: null });
  }

  function patchOnline(patch: Partial<OnlineState>) {
    const o = get().online;
    if (o) set({ online: { ...o, ...patch } });
  }

  function onServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'room':
        set({
          online: {
            roomId: msg.roomId,
            seat: msg.seat,
            players: msg.players,
            opponent: msg.players[msg.seat === 0 ? 1 : 0] ?? '',
            status: msg.players[0] && msg.players[1] ? 'playing' : 'waiting',
            ready: [false, false],
            error: null,
          },
        });
        return;
      case 'matchStart': {
        resetTable(msg.stacks);
        onlineHandDone = false;
        onlineMatchWinner = null;
        matchRecord = {
          id: msg.matchId, schemaVersion: SCHEMA_VERSION, startedAt: Date.now(), endedAt: null, seed: msg.seed,
          difficulty: 'human', opponentName: msg.opponent, config: msg.config, result: 'in-progress', handsPlayed: 0, finalStacks: [...msg.stacks],
        };
        void saveMatch({ ...matchRecord }).then(() => abandonOpenMatches(msg.matchId)).catch((err) => console.error('기록 저장 실패', err));
        patchOnline({ status: 'playing', opponent: msg.opponent, ready: [false, false], error: null });
        beginHandRecording();
        queue.push({ kind: 'shuffle' });
        return;
      }
      case 'events': {
        // 새 핸드가 시작되면 지난 핸드의 카드를 거둬들인다
        if (msg.events.some((e) => e.t === 'handStart') && get().visual.handNo > 0) {
          beginHandRecording();
          queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
        }
        if (msg.events.some((e) => e.t === 'handStart')) {
          onlineHandDone = false;
          patchOnline({ ready: [false, false] });
        }
        if (msg.events.some((e) => e.t === 'handEnd')) onlineHandDone = true;
        const end = msg.events.find((e) => e.t === 'matchEnd');
        if (end && end.t === 'matchEnd') onlineMatchWinner = end.winner;
        set({ onlineView: msg.view });
        enqueue(msg.events);
        return;
      }
      case 'handRecord':
        void saveOnlineRecord(msg.record);
        return;
      case 'waitingNext':
        patchOnline({ ready: msg.ready });
        return;
      case 'opponentLeft':
        patchOnline({ status: 'ended', error: '상대가 나갔습니다' });
        set({ phase: 'idle', thinking: null, onlineView: null });
        return;
      case 'error':
        patchOnline({ error: msg.message });
        return;
    }
  }

  async function saveOnlineRecord(record: HandRecord) {
    const mr = matchRecord;
    if (!mr) return;
    // 승률은 서버가 모르는 내 화면 계산값으로 채운다
    const rec: HandRecord = { ...record, equity: await equityOfHand(record.handNo) };
    useCoach.getState().reviewOne(rec);
    mr.handsPlayed = rec.handNo;
    const award = [...rec.events].reverse().find((e) => e.t === 'award');
    if (award && award.t === 'award') mr.finalStacks = [...award.stacks];
    const end = rec.events.find((e) => e.t === 'matchEnd');
    if (end && end.t === 'matchEnd') {
      mr.result = end.winner === 0 ? 'win' : 'loss';
      mr.endedAt = Date.now();
    }
    try {
      await saveHand(rec);
      await saveMatch({ ...mr });
    } catch (err) {
      console.error('기록 저장 실패', err);
    }
  }

  async function connect(first: () => void) {
    get().onlineLeave();
    client = new OnlineClient(onServerMessage, (reason) => {
      if (get().online) patchOnline({ status: 'ended', error: reason });
      set({ phase: 'idle', thinking: null, onlineView: null });
    });
    await client.connect();
    set({ online: { roomId: '', seat: 0, players: [null, null], opponent: '', status: 'waiting', ready: [false, false], error: null } });
    first();
  }

  return {
    match: null,
    // 게임 시작 전에도 시작 칩을 보여준다
    visual: initialVisual([50_000, 50_000]),
    phase: 'idle',
    thinking: null,
    aiDecisions: [],
    online: null,
    onlineView: null,

    newMatch(seed = randomSeed()) {
      if (get().online) get().onlineLeave();
      generation++;
      queue.length = 0;
      pumping = false;
      clearTimeout(autoNextTimer);
      const settings = useSettings.getState();
      const created = createMatch(matchConfigFrom(settings), seed);
      ai = createAI(settings.difficulty, seed);
      observedHand = 0;
      matchRecord = {
        id: newId(), schemaVersion: SCHEMA_VERSION, startedAt: Date.now(), endedAt: null, seed,
        difficulty: settings.difficulty, config: created.config, result: 'in-progress', handsPlayed: 0, finalStacks: [...created.stacks],
      };
      const mid = matchRecord.id;
      void saveMatch({ ...matchRecord }).then(() => abandonOpenMatches(mid)).catch((err) => console.error('기록 저장 실패', err));
      beginHandRecording();
      const r = startHand(created);
      set({ match: r.state, visual: initialVisual(created.stacks), phase: 'animating', thinking: null, aiDecisions: [] });
      queue.push({ kind: 'shuffle' });
      enqueue(r.events);
    },

    act(action) {
      const { match, phase, online } = get();
      if (phase !== 'human') return;
      if (online) {
        client?.send({ type: 'act', action });
        set({ phase: 'ai', thinking: 1, onlineView: null });
        return;
      }
      if (!match) return;
      const r = applyAction(match, 0, action);
      set({ match: r.state, phase: 'animating' });
      enqueue(r.events);
    },

    nextHand() {
      const { match, phase, online } = get();
      if (online) {
        if (phase !== 'handOver' && phase !== 'matchOver') return;
        client?.send({ type: 'next' });
        patchOnline({ ready: [true, online.ready[1]] });
        return;
      }
      if (!match || phase !== 'handOver') return;
      clearTimeout(autoNextTimer);
      beginHandRecording();
      const r = startHand(match);
      set({ match: r.state, phase: 'animating', aiDecisions: [] });
      queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
      enqueue(r.events);
    },

    onlineCreate: (name) => connect(() => client!.send({ type: 'create', name })),
    onlineJoin: (roomId, name) => connect(() => client!.send({ type: 'join', roomId: roomId.trim().toUpperCase(), name })),

    onlineLeave() {
      client?.send({ type: 'leave' });
      client?.close();
      client = null;
      if (get().online) {
        generation++;
        queue.length = 0;
        pumping = false;
        set({ online: null, onlineView: null, match: null, phase: 'idle', thinking: null, visual: initialVisual([50_000, 50_000]) });
      }
    },
  };
});
