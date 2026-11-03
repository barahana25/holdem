import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import { exactEquity } from '../../src/engine/equity';
import type { EquityProgress } from '../../src/workers/equityProtocol';
import { MC_CHUNK, runEquityJob } from '../../src/workers/runEquityJob';

const c = parseCards;

describe('Worker 작업 루프', () => {
  it('몬테카를로: 청크마다 진행 상황을 보내고 마지막만 done', async () => {
    const msgs: EquityProgress[] = [];
    await runEquityJob(
      { type: 'start', jobId: 1, mode: 'player', hero: c('As Ah'), board: [], maxIterations: 10_000, seed: 's' },
      (m) => msgs.push(m),
      () => false,
    );
    expect(msgs).toHaveLength(10_000 / MC_CHUNK);
    expect(msgs.map((m) => m.n)).toEqual([2000, 4000, 6000, 8000, 10000]);
    expect(msgs.filter((m) => m.done)).toHaveLength(1);
    expect(msgs.at(-1)!.done).toBe(true);
    // 시행이 늘수록 신뢰구간이 좁아진다
    expect(msgs.at(-1)!.halfWidth).toBeLessThan(msgs[0]!.halfWidth);
  });

  it('목표 신뢰구간에 도달하면 일찍 끝낸다', async () => {
    const msgs: EquityProgress[] = [];
    await runEquityJob(
      { type: 'start', jobId: 2, mode: 'player', hero: c('7c 2d'), board: [], maxIterations: 1_000_000, targetHalfWidth: 0.01, seed: 't' },
      (m) => msgs.push(m),
      () => false,
    );
    const last = msgs.at(-1)!;
    expect(last.done).toBe(true);
    expect(last.halfWidth).toBeLessThan(0.01);
    expect(last.n).toBeLessThan(1_000_000);
  });

  it('취소되면 더 이상 메시지를 보내지 않는다', async () => {
    const msgs: EquityProgress[] = [];
    let cancel = false;
    await runEquityJob(
      { type: 'start', jobId: 3, mode: 'player', hero: c('Kd Qd'), board: [], maxIterations: 100_000, seed: 'u' },
      (m) => {
        msgs.push(m);
        if (msgs.length === 2) cancel = true;
      },
      () => cancel,
    );
    expect(msgs).toHaveLength(2);
    expect(msgs.some((m) => m.done)).toBe(false);
  });

  it('완전 탐색: 최종 결과가 엔진 직접 계산과 같다', async () => {
    const msgs: EquityProgress[] = [];
    await runEquityJob(
      { type: 'start', jobId: 4, mode: 'exact', hero: c('As Ks'), villain: c('Qh Qd'), board: c('Qs 7c 2d'), seed: 'x' },
      (m) => msgs.push(m),
      () => false,
    );
    const last = msgs.at(-1)!;
    expect(last.done).toBe(true);
    expect(last.progress).toBe(1);
    expect(last.equity).toBe(exactEquity(c('As Ks'), c('Qh Qd'), c('Qs 7c 2d')).equity);
  });
});
