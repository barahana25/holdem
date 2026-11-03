import { ExactEquity, MonteCarlo } from '../engine/equity';
import type { EquityProgress, EquityStartRequest } from './equityProtocol';

// Worker 안에서 도는 작업 루프. Worker 객체와 분리해 Node 테스트에서도 실행할 수 있다.
// 청크 사이에 이벤트 루프를 양보해 취소 메시지를 받을 수 있게 한다 (D-011).

export const MC_CHUNK = 2_000;
const MIN_ITERATIONS_FOR_STOP = 2_000;
/** 완전 탐색 진행률 보고 간격 (ms) */
const EXACT_REPORT_MS = 50;

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function runEquityJob(
  req: EquityStartRequest,
  post: (msg: EquityProgress) => void,
  isCancelled: () => boolean,
): Promise<void> {
  const t0 = performance.now();
  const elapsed = () => performance.now() - t0;

  if (req.mode === 'exact') {
    if (!req.villain) throw new Error('exact 모드에는 상대 카드가 필요하다');
    const job = new ExactEquity(req.hero, req.villain, req.board);
    let lastReport = 0;
    while (job.step()) {
      if (performance.now() - lastReport > EXACT_REPORT_MS) {
        lastReport = performance.now();
        post({ ...job.result(), jobId: req.jobId, done: false, progress: job.processed / job.total, elapsedMs: elapsed() });
        await yieldToEventLoop();
        if (isCancelled()) return;
      }
    }
    post({ ...job.result(), jobId: req.jobId, done: true, progress: 1, elapsedMs: elapsed() });
    return;
  }

  const max = req.maxIterations ?? 20_000;
  const mc = new MonteCarlo({ hero: req.hero, board: req.board, villain: req.villain, opponents: req.villain ? 1 : req.opponents, seed: req.seed });
  let n = 0;
  while (n < max) {
    const chunk = Math.min(MC_CHUNK, max - n);
    mc.run(chunk);
    n += chunk;
    const r = mc.result();
    const reachedTarget =
      req.targetHalfWidth !== undefined && n >= MIN_ITERATIONS_FOR_STOP && r.halfWidth < req.targetHalfWidth;
    const done = n >= max || reachedTarget;
    post({ ...r, jobId: req.jobId, done, progress: n / max, elapsedMs: elapsed() });
    if (done) return;
    await yieldToEventLoop();
    if (isCancelled()) return;
  }
}
