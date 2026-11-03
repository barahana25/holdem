/// <reference lib="webworker" />
import { reviewHand, reviewMultiHand } from '../engine/coach';
import type { CoachRequest, CoachResponse } from './coachProtocol';

// 코치 평가 Worker: 핸드 하나당 몬테카를로 수천 회 × 결정 수라서 메인 스레드에서 돌리지 않는다.
// 핸드 사이에 이벤트 루프를 양보해 취소 메시지를 받는다.

const cancelled = new Set<number>();
const post = (m: CoachResponse) => self.postMessage(m);
const yieldToEventLoop = () => new Promise<void>((r) => setTimeout(r, 0));

self.onmessage = async (e: MessageEvent<CoachRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.jobId);
    return;
  }
  const { jobId, hands } = msg;
  try {
    for (const [index, hand] of hands.entries()) {
      if (cancelled.has(jobId)) break;
      post({ jobId, type: 'review', review: 'kind' in hand && hand.kind === 'multi' ? reviewMultiHand(hand) : reviewHand(hand as Exclude<typeof hand, { kind: 'multi' }>), index, total: hands.length });
      await yieldToEventLoop();
    }
    post({ jobId, type: 'done' });
  } catch (err) {
    post({ jobId, type: 'error', error: String(err) });
  } finally {
    cancelled.delete(jobId);
  }
};
