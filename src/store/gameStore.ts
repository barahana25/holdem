import { create } from 'zustand';
import { callingStation } from '../engine/ai/callingStation';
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
import { randomSeed } from '../engine/rng';
import { applyStep, expandEvents, initialVisual, stepDuration, type VisualState, type VisualStep } from '../ui/director/visual';
import { useEquity } from './equityStore';
import { matchConfigFrom, scaled, useSettings } from './settingsStore';

// 게임 진행 + 연출 큐
// 엔진 이벤트 → 연출 단계(VisualStep) 큐 → 한 단계씩 화면 상태(visual)에 반영하며 기다린다.
// 큐가 비면 다음 차례(사람 입력 대기 / AI 생각 / 핸드 종료)를 정한다.

export type Phase = 'idle' | 'animating' | 'human' | 'ai' | 'handOver' | 'matchOver';

interface GameStore {
  match: MatchState | null;
  visual: VisualState;
  phase: Phase;
  thinking: Seat | null;
  newMatch(seed?: string): void;
  act(action: Action): void;
  nextHand(): void;
}

const queue: VisualStep[] = [];
let pumping = false;
/** 새 매치를 시작하면 이전 매치의 대기 중인 타이머를 무효화한다 */
let generation = 0;
let autoNextTimer: ReturnType<typeof setTimeout> | undefined;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const speed = () => useSettings.getState().animSpeed;

export const useGame = create<GameStore>()((set, get) => {
  function enqueue(events: GameEvent[]) {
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
      const visual = applyStep(get().visual, step);
      set({ visual });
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
    const hole = (seat: Seat): Card[] =>
      v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === seat).map((c) => c.card);
    if (isDealDone) useEquity.getState().reset(v.handNo, settings.equityMode);
    useEquity.getState().request({
      handNo: v.handNo,
      street: v.street,
      mode: settings.equityMode,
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
      if (m.winner !== null) return set({ phase: 'matchOver', thinking: null });
      set({ phase: 'handOver', thinking: null });
      if (useSettings.getState().autoNextHand) {
        clearTimeout(autoNextTimer);
        autoNextTimer = setTimeout(() => gen === generation && get().phase === 'handOver' && get().nextHand(), 2500);
      }
      return;
    }
    if (h.toAct === 0) return set({ phase: 'human', thinking: null });
    if (h.toAct === 1) void aiTurn(gen);
  }

  async function aiTurn(gen: number) {
    set({ phase: 'ai', thinking: 1 });
    // 즉시 행동하면 부자연스러우므로 잠깐 "생각"한다
    const think = 550 + Math.random() * 650;
    await sleep(Math.max(scaled(think, speed()), 120));
    if (gen !== generation) return;
    const m = get().match!;
    const action = callingStation(toPlayerView(m, 1));
    const r = applyAction(m, 1, action);
    set({ match: r.state, thinking: null });
    enqueue(r.events);
  }

  return {
    match: null,
    // 게임 시작 전에도 시작 칩을 보여준다
    visual: initialVisual([50_000, 50_000]),
    phase: 'idle',
    thinking: null,

    newMatch(seed = randomSeed()) {
      generation++;
      queue.length = 0;
      pumping = false;
      clearTimeout(autoNextTimer);
      const config = matchConfigFrom(useSettings.getState());
      const created = createMatch(config, seed);
      const r = startHand(created);
      set({ match: r.state, visual: initialVisual(created.stacks), phase: 'animating', thinking: null });
      queue.push({ kind: 'shuffle' });
      enqueue(r.events);
    },

    act(action) {
      const { match, phase } = get();
      if (!match || phase !== 'human') return;
      const r = applyAction(match, 0, action);
      set({ match: r.state, phase: 'animating' });
      enqueue(r.events);
    },

    nextHand() {
      const { match, phase } = get();
      if (!match || phase !== 'handOver') return;
      clearTimeout(autoNextTimer);
      const r = startHand(match);
      set({ match: r.state, phase: 'animating' });
      queue.push({ kind: 'cleanup' }, { kind: 'shuffle' });
      enqueue(r.events);
    },
  };
});
