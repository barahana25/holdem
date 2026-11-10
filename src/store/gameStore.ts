import { create } from 'zustand';
import { type AIPlayer, createAI, type Rationale } from '../engine/ai';
import type { Card } from '../engine/cards';
import {
  type Action,
  applyAction,
  createMatch,
  type GameEvent,
  type MatchState,
  type Seat,
  startHand,
  toPlayerView,
} from '../engine/game';
import { buildHandRecord, type HandRecord, type MatchRecord, SCHEMA_VERSION } from '../engine/records';
import { randomSeed } from '../engine/rng';
import { abandonOpenMatches, newId, saveHand, saveMatch } from '../services/records';
import { applyStep, expandEvents, initialVisual, stepDuration, type VisualState, type VisualStep } from '../ui/director/visual';
import { playSound, playSounds } from '../ui/sound/player';
import { soundsForStep } from '../ui/sound/sounds';
import { useCoach } from './coachStore';
import { useEquity } from './equityStore';
import { matchConfigFrom, scaled, useSettings } from './settingsStore';

// 게임 진행 + 연출 큐
// 엔진 이벤트 → 연출 단계(VisualStep) 큐 → 한 단계씩 화면 상태(visual)에 반영하며 기다린다.
// 큐가 비면 다음 차례(사람 입력 대기 / AI 생각 / 핸드 종료)를 정한다.
// 온라인 방(2~10명)은 onlineStore가 따로 맡는다 (D-037).

export type Phase = 'idle' | 'animating' | 'human' | 'ai' | 'handOver' | 'matchOver';

interface GameStore {
  match: MatchState | null;
  visual: VisualState;
  phase: Phase;
  thinking: Seat | null;
  /** 이번 핸드에서 AI가 내린 결정의 근거 (디버그 패널) */
  aiDecisions: Rationale[];
  newMatch(seed?: string): void;
  act(action: Action): void;
  nextHand(): void;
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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const speed = () => useSettings.getState().animSpeed;

export const useGame = create<GameStore>()((set, get) => {
  function enqueue(events: GameEvent[]) {
    handEvents.push(...events);
    const revealOpponent = useSettings.getState().equityMode === 'spectator';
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
      if (useSettings.getState().sound) playSounds(soundsForStep(step, prev, visual), useSettings.getState().voice);
      onStepShown(step, visual);
      const ms = scaled(stepDuration(step, visual), speed());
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
    // 대전 전에 실시간 승률을 껐으면 계산하지 않는다
    if (!settings.showEquity) return;
    const mode = settings.equityMode;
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
    const eq = useEquity.getState();
    await eq.whenIdle();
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

  return {
    match: null,
    // 게임 시작 전에도 시작 칩을 보여준다
    visual: initialVisual([50_000, 50_000]),
    phase: 'idle',
    thinking: null,
    aiDecisions: [],

    newMatch(seed = randomSeed()) {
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
      const { match, phase } = get();
      if (phase !== 'human' || !match) return;
      const r = applyAction(match, 0, action);
      set({ match: r.state, phase: 'animating' });
      enqueue(r.events);
    },

    nextHand() {
      const { match, phase } = get();
      if (!match || phase !== 'handOver') return;
      clearTimeout(autoNextTimer);
      beginHandRecording();
      const r = startHand(match);
      set({ match: r.state, phase: 'animating', aiDecisions: [] });
      queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
      enqueue(r.events);
    },
  };
});
