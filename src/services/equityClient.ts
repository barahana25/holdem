import type { EquityProgress, EquityStartRequest } from '../workers/equityProtocol';

// 화면 쪽에서 승률 Worker를 쓰는 래퍼: 요청 → 진행 콜백 → 완료 Promise, 언제든 취소 가능

export type EquityJobInput = Omit<EquityStartRequest, 'type' | 'jobId'>;

export interface EquityJob {
  jobId: number;
  /** 완료 결과. 취소되면 null */
  result: Promise<EquityProgress | null>;
  cancel(): void;
}

export class EquityClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly listeners = new Map<number, (msg: EquityProgress | { jobId: number; error: string }) => void>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/equity.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<EquityProgress | { jobId: number; error: string }>) =>
        this.listeners.get(e.data.jobId)?.(e.data);
    }
    return this.worker;
  }

  start(input: EquityJobInput, onProgress?: (p: EquityProgress) => void): EquityJob {
    const worker = this.ensureWorker();
    const jobId = this.nextId++;
    let settle: (v: EquityProgress | null) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const result = new Promise<EquityProgress | null>((res, rej) => {
      settle = res;
      fail = rej;
    });

    this.listeners.set(jobId, (msg) => {
      if ('error' in msg) {
        this.listeners.delete(jobId);
        fail(new Error(msg.error));
        return;
      }
      onProgress?.(msg);
      if (msg.done) {
        this.listeners.delete(jobId);
        settle(msg);
      }
    });
    worker.postMessage({ ...input, type: 'start', jobId } satisfies EquityStartRequest);

    return {
      jobId,
      result,
      cancel: () => {
        if (!this.listeners.delete(jobId)) return;
        worker.postMessage({ type: 'cancel', jobId });
        settle(null);
      },
    };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.listeners.clear();
  }
}

export const equityClient = new EquityClient();
