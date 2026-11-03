import type { MatchConfig } from './types';

/** 기본 레벨표 (D-021). 마지막 레벨 이후로는 유지 */
export const DEFAULT_BLIND_LEVELS: readonly (readonly [number, number])[] = [
  [250, 500],
  [300, 600],
  [400, 800],
  [500, 1000],
  [750, 1500],
  [1000, 2000],
  [1500, 3000],
  [2000, 4000],
  [3000, 6000],
];

/** 시작 BB에서 기본 레벨표와 같은 비율로 올라가는 레벨표 (D-042). SB는 BB의 절반 */
export function blindLevelsFrom(bb: number): (readonly [number, number])[] {
  const ratios = DEFAULT_BLIND_LEVELS.map(([, b]) => b / DEFAULT_BLIND_LEVELS[0]![1]);
  return ratios.map((r) => {
    const big = Math.round(bb * r);
    return [Math.round(big / 2), big] as const;
  });
}

export const DEFAULT_CONFIG: MatchConfig = {
  startingStack: 50_000,
  blindLevels: DEFAULT_BLIND_LEVELS,
  handsPerLevel: 10,
};

/** handNo는 1부터. 1~10핸드 = 레벨 0, 11~20핸드 = 레벨 1 … */
export function blindsFor(config: MatchConfig, handNo: number): { sb: number; bb: number; level: number } {
  const last = config.blindLevels.length - 1;
  const level = config.handsPerLevel ? Math.min(Math.floor((handNo - 1) / config.handsPerLevel), last) : 0;
  const [sb, bb] = config.blindLevels[level]!;
  return { sb, bb, level };
}
