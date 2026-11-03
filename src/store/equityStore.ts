import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { Card } from '../engine/cards';
import type { Street } from '../engine/game';
import { equityClient, type EquityJob } from '../services/equityClient';
import type { EquityMode } from './settingsStore';

// 스트리트별 승률 (사람 기준). 몬테카를로 중간값은 수렴 그래프용으로 모두 남긴다 (D-022)
// 오프라인(컴퓨터 대전)과 온라인 방이 서로 섞이지 않도록 스토어를 따로 만든다 (D-037)

export interface EquityPoint {
  street: Street;
  win: number;
  tie: number;
  lose: number;
  equity: number;
  halfWidth: number;
  n: number;
  exhaustive: boolean;
  elapsedMs: number;
}

export interface TrajectoryPoint {
  n: number;
  equity: number;
  lo: number;
  hi: number;
}

export interface EquityRequest {
  handNo: number;
  street: Street;
  mode: EquityMode;
  hero: Card[];
  villain: Card[];
  board: Card[];
  iterations: number;
  /** 플레이어 시점의 상대 수 (다인원, 기본 1) */
  opponents?: number;
}

export interface EquityStore {
  handNo: number;
  mode: EquityMode;
  /** 상대 수 (화면 문구용) */
  opponents: number;
  byStreet: EquityPoint[];
  live: { street: Street; progress: number; trajectory: TrajectoryPoint[]; latest: EquityPoint | null } | null;
  reset(handNo: number, mode: EquityMode): void;
  request(args: EquityRequest): void;
  /** 대기 중인 계산이 모두 끝나면 resolve (기록 저장 전에 마지막 스트리트 승률을 기다린다) */
  whenIdle(timeoutMs?: number): Promise<void>;
}

export type EquityStoreHook = UseBoundStore<StoreApi<EquityStore>>;

export function createEquityStore(): EquityStoreHook {
  let job: EquityJob | null = null;
  /** 같은 핸드 안의 요청은 취소하지 않고 순서대로 계산한다 (올인 런아웃에서 플랍·턴·리버가 한꺼번에 공개될 때) */
  const pending: EquityRequest[] = [];
  let idleWaiters: (() => void)[] = [];

  return create<EquityStore>()((set, get) => {
    function runNext() {
      if (job) return;
      const next = pending.shift();
      if (!next) {
        idleWaiters.forEach((w) => w());
        idleWaiters = [];
        return;
      }
      const { handNo, street, mode, hero, villain, board, iterations } = next;
      const opponents = next.opponents ?? 1;
      set({ mode, opponents, live: { street, progress: 0, trajectory: [], latest: null } });

      const current = equityClient.start(
        {
          mode: mode === 'spectator' ? 'exact' : 'player',
          hero,
          villain: mode === 'spectator' ? villain : undefined,
          opponents,
          board,
          maxIterations: iterations,
          seed: `eq/${handNo}/${street}`,
        },
        (p) => {
          if (get().handNo !== handNo) return;
          const point: EquityPoint = {
            street, win: p.win, tie: p.tie, lose: p.lose, equity: p.equity,
            halfWidth: p.halfWidth, n: p.n, exhaustive: p.exhaustive, elapsedMs: p.elapsedMs,
          };
          set((s) => ({
            live: {
              street,
              progress: p.progress,
              latest: point,
              trajectory: p.exhaustive
                ? s.live?.trajectory ?? []
                : [...(s.live?.trajectory ?? []), { n: p.n, equity: p.equity, lo: p.equity - p.halfWidth, hi: p.equity + p.halfWidth }],
            },
            byStreet: p.done ? [...s.byStreet.filter((b) => b.street !== street), point] : s.byStreet,
          }));
        },
      );
      job = current;
      // 끝나거나(결과) 취소되면(null) 다음 요청으로
      void current.result.finally(() => {
        if (job === current) {
          job = null;
          runNext();
        }
      });
    }

    return {
      handNo: 0,
      mode: 'player',
      opponents: 1,
      byStreet: [],
      live: null,

      reset(handNo, mode) {
        pending.length = 0;
        job?.cancel();
        job = null;
        set({ handNo, mode, byStreet: [], live: null });
      },

      request(args) {
        if (get().handNo !== args.handNo) get().reset(args.handNo, args.mode);
        pending.push(args);
        runNext();
      },

      whenIdle(timeoutMs = 3000) {
        if (!job && pending.length === 0) return Promise.resolve();
        return new Promise((resolve) => {
          idleWaiters.push(resolve);
          setTimeout(resolve, timeoutMs);
        });
      },
    };
  });
}

/** 오프라인(컴퓨터 대전) 승률 */
export const useEquity = createEquityStore();
/** 온라인 방 승률 */
export const useOnlineEquity = createEquityStore();
