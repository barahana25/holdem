import { create } from 'zustand';
import type { HandReview } from '../engine/coach';
import type { AnyHandRecord } from '../engine/records';
import { type CoachJob, coachClient } from '../services/coachClient';

// 코치 평가 결과 보관. 테이블 패널은 latest, 코치 화면은 byHand 전체를 쓴다.

interface CoachStore {
  byHand: Record<string, HandReview>;
  /** 가장 최근에 끝난 핸드의 평가 (테이블 옆 패널) */
  latestId: string | null;
  /** 일괄 평가 진행률 */
  progress: { done: number; total: number } | null;
  error: string | null;
  /** 핸드 하나 평가 (게임 중 핸드가 끝날 때) */
  reviewOne(hand: AnyHandRecord): void;
  /** 여러 핸드 평가 (코치 화면). 이전 일괄 작업은 취소한다 */
  reviewAll(hands: readonly AnyHandRecord[]): void;
  clear(): void;
}

let batch: CoachJob | null = null;

export const useCoach = create<CoachStore>()((set) => ({
  byHand: {},
  latestId: null,
  progress: null,
  error: null,

  reviewOne(hand) {
    set({ latestId: hand.id });
    const job = coachClient.review([hand], (review) => set((s) => ({ byHand: { ...s.byHand, [review.handId]: review } })));
    job.done.catch((e: unknown) => set({ error: String(e) }));
  },

  reviewAll(hands) {
    batch?.cancel();
    const todo = hands.filter((h) => !coachClient.cached(h.id));
    if (!todo.length && hands.every((h) => coachClient.cached(h.id))) {
      // 전부 캐시에 있으면 한 번에 반영
      set((s) => {
        const byHand = { ...s.byHand };
        for (const h of hands) byHand[h.id] = coachClient.cached(h.id)!;
        return { byHand, progress: null };
      });
      return;
    }
    set({ progress: { done: 0, total: hands.length }, error: null });
    const pending: HandReview[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    // 핸드마다 set하면 수백 번 렌더링하므로 50ms 단위로 모아 반영
    const flush = () => {
      flushTimer = undefined;
      if (!pending.length) return;
      const got = pending.splice(0);
      set((s) => {
        const byHand = { ...s.byHand };
        for (const r of got) byHand[r.handId] = r;
        return { byHand };
      });
    };
    const job = coachClient.review(hands, (review, progress) => {
      pending.push(review);
      set({ progress });
      flushTimer ??= setTimeout(flush, 50);
    });
    batch = job;
    job.done
      .then(() => {
        clearTimeout(flushTimer);
        flush();
        if (batch === job) {
          batch = null;
          set({ progress: null });
        }
      })
      .catch((e: unknown) => set({ error: String(e), progress: null }));
  },

  clear() {
    batch?.cancel();
    batch = null;
    coachClient.clear();
    set({ byHand: {}, latestId: null, progress: null, error: null });
  },
}));
