/// <reference lib="webworker" />
import type { EquityProgress, EquityRequest } from './equityProtocol';
import { runEquityJob } from './runEquityJob';

// 승률 계산 Worker: 한 번에 한 작업만 실행하고, 새 작업이 오면 이전 작업은 취소된다

let current = 0;
const cancelled = new Set<number>();

self.onmessage = (e: MessageEvent<EquityRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.jobId);
    return;
  }
  if (current) cancelled.add(current);
  current = msg.jobId;
  const jobId = msg.jobId;
  runEquityJob(msg, (p: EquityProgress) => self.postMessage(p), () => cancelled.has(jobId))
    .catch((err: unknown) => self.postMessage({ jobId, error: String(err) }))
    .finally(() => cancelled.delete(jobId));
};
