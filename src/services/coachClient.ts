import { COACH_VERSION, type HandReview } from '../engine/coach';
import type { AnyHandRecord } from '../engine/records';
import type { CoachRequest, CoachResponse } from '../workers/coachProtocol';

// 화면 쪽에서 코치 Worker를 쓰는 래퍼. 평가는 결정론적이므로 핸드 ID별로 메모리에 캐시한다.

export interface CoachJob {
  jobId: number;
  done: Promise<void>;
  cancel(): void;
}

export class CoachClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly listeners = new Map<number, (m: CoachResponse) => void>();
  private readonly cache = new Map<string, HandReview>();
  private readonly cacheVersion = COACH_VERSION;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/coach.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<CoachResponse>) => this.listeners.get(e.data.jobId)?.(e.data);
    }
    return this.worker;
  }

  cached(handId: string): HandReview | undefined {
    return this.cache.get(handId);
  }

  /** 캐시에 없는 핸드만 Worker에 보내고, 하나씩 끝날 때마다 onReview를 부른다 */
  review(hands: readonly AnyHandRecord[], onReview: (review: HandReview, progress: { done: number; total: number }) => void): CoachJob {
    const need = hands.filter((h) => !this.cache.has(h.id));
    const total = hands.length;
    let doneCount = 0;
    for (const h of hands) {
      const hit = this.cache.get(h.id);
      if (hit) onReview(hit, { done: ++doneCount, total });
    }
    if (!need.length) return { jobId: 0, done: Promise.resolve(), cancel() {} };

    const worker = this.ensureWorker();
    const jobId = this.nextId++;
    let settle: () => void = () => {};
    let fail: (e: Error) => void = () => {};
    const done = new Promise<void>((res, rej) => {
      settle = res;
      fail = rej;
    });
    this.listeners.set(jobId, (m) => {
      if (m.type === 'review') {
        this.cache.set(m.review.handId, m.review);
        onReview(m.review, { done: ++doneCount, total });
      } else if (m.type === 'done') {
        this.listeners.delete(jobId);
        settle();
      } else {
        this.listeners.delete(jobId);
        fail(new Error(m.error));
      }
    });
    worker.postMessage({ type: 'review', jobId, hands: need } satisfies CoachRequest);
    return {
      jobId,
      done,
      cancel: () => {
        if (!this.listeners.delete(jobId)) return;
        worker.postMessage({ type: 'cancel', jobId } satisfies CoachRequest);
        settle();
      },
    };
  }

  /** 기록 초기화 등으로 캐시가 무의미해졌을 때 */
  clear(): void {
    this.cache.clear();
  }

  get version(): number {
    return this.cacheVersion;
  }
}

export const coachClient = new CoachClient();
