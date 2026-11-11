import type { Difficulty } from './types';

// 난이도별 파라미터 (architecture.md 4.5). 값은 scripts/arena.ts 대전 결과로 조정했다.

export interface DifficultyParams {
  label: string;
  /** 승률 추정 몬테카를로 시행 수 */
  samples: number;
  /** 승률 추정에 더하는 노이즈 표준편차 (부정확한 판단 흉내) */
  equityNoise: number;
  /** 상대 행동으로 레인지를 좁히는가 (항상) */
  useRange: boolean;
  /** 큰 베팅을 받을 때만 레인지를 좁히는가 */
  rangeOnBigBets: boolean;
  /** 상대 폴드 성향을 학습하는가 */
  learnOpponent: boolean;
  /** softmax 온도 (BB 단위 기대값 기준). 높을수록 무작위 */
  temperature: number;
  /** 승률이 낮을 때 블러핑할 확률 */
  bluffFreq: number;
  /** 강한 패를 약하게 플레이할 확률 */
  slowplayFreq: number;
  /** 플랍 이후 베팅 크기 후보 (팟 대비 비율) */
  betSizes: number[];
  /** 프리플랍 첫 레이즈 크기 (BB 배수) */
  openSizes: number[];
  /** 올인을 후보에 넣는가 */
  considerAllIn: boolean;
  /** 프리플랍 리레이즈 문턱: [레이즈 1번 맞섰을 때, 2번 이상] 핸드 백분위 (0.85 = 상위 15%) */
  reraiseTop: [number, number];
  /** 플랍 이후 상대 베팅에 다시 레이즈하려면 필요한 최소 승률 */
  postflopReraiseEquity: number;
}

const HARD: DifficultyParams = {
  label: '어려움',
  samples: 3000,
  equityNoise: 0,
  useRange: true,
  rangeOnBigBets: true,
  learnOpponent: true,
  // arena 튜닝: 온도 0.5 → 0.25에서 보통 상대 승률 53.8% → 58.3% (각 400매치)
  temperature: 0.25,
  bluffFreq: 0.07,
  slowplayFreq: 0.2,
  betSizes: [0.33, 0.66, 1, 1.5],
  openSizes: [2.2, 2.5, 3],
  considerAllIn: true,
  reraiseTop: [0.85, 0.95],
  postflopReraiseEquity: 0.65,
};

export const DIFFICULTY: Record<Difficulty, DifficultyParams> = {
  easy: {
    label: '쉬움',
    samples: 300,
    equityNoise: 0.08,
    useRange: false,
    rangeOnBigBets: false,
    learnOpponent: false,
    temperature: 3,
    bluffFreq: 0.03,
    slowplayFreq: 0,
    betSizes: [0.5],
    openSizes: [2.5],
    considerAllIn: false,
    reraiseTop: [0.7, 0.88],
    postflopReraiseEquity: 0.58,
  },
  normal: {
    label: '보통',
    samples: 1500,
    equityNoise: 0.03,
    useRange: false,
    rangeOnBigBets: true,
    learnOpponent: false,
    temperature: 1.2,
    bluffFreq: 0.1,
    slowplayFreq: 0.15,
    betSizes: [0.5, 0.75],
    openSizes: [2.5, 3],
    considerAllIn: true,
    reraiseTop: [0.82, 0.94],
    postflopReraiseEquity: 0.62,
  },
  hard: HARD,
  // 최강(D-058)은 학습한 전략표로 두고, 표에 없는 상황만 어려움과 같은 계산으로 둔다
  master: { ...HARD, label: '최강' },
};
