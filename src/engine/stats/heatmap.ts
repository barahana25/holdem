import type { HandRecord } from '../records';
import { comboCount, STARTING_HAND_GRID } from '../startingHands';

// 169 시작핸드 히트맵 (D-020): 발생 빈도, 이론 승률(프리플랍 계산값 평균), 실제 결과

export interface HeatCell {
  key: string;
  row: number;
  col: number;
  count: number;
  /** 무작위로 나눠 줄 때 기대 빈도 (조합 수 / 1326) */
  expectedFreq: number;
  /** 프리플랍 승률 평균 (무작위 상대) */
  theoreticalEquity: number | null;
  /** 실제 핸드 승률 (찹 0.5) */
  actualWinRate: number | null;
  /** 핸드당 평균 칩 손익 */
  avgDelta: number | null;
  /** 실제 − 이론: 양수면 이론보다 잘 풀린 핸드 */
  edge: number | null;
}

export function buildHeatmap(hands: readonly HandRecord[]): HeatCell[][] {
  const acc = new Map<string, { count: number; eq: number; win: number; delta: number }>();
  for (const h of hands) {
    const a = acc.get(h.startingHand) ?? { count: 0, eq: 0, win: 0, delta: 0 };
    a.count++;
    a.eq += h.preflopEquity;
    a.win += h.result.winner === 'split' ? 0.5 : h.result.winner === 0 ? 1 : 0;
    a.delta += h.result.playerDelta;
    acc.set(h.startingHand, a);
  }
  return STARTING_HAND_GRID.map((row, r) =>
    row.map((key, c) => {
      const a = acc.get(key);
      const n = a?.count ?? 0;
      const theoretical = n ? a!.eq / n : null;
      const actual = n ? a!.win / n : null;
      return {
        key, row: r, col: c, count: n,
        expectedFreq: comboCount(key) / 1326,
        theoreticalEquity: theoretical,
        actualWinRate: actual,
        avgDelta: n ? a!.delta / n : null,
        edge: theoretical !== null && actual !== null ? actual - theoretical : null,
      };
    }),
  );
}
