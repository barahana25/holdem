import type { Action, LoggedAction, PlayerView, Seat } from '../game';

/** 계산으로 두는 난이도 (D-013) */
export type CalcDifficulty = 'easy' | 'normal' | 'hard';
/** master = "최강": 미리 학습한 헤즈업 전략표 (D-058) */
export type Difficulty = CalcDifficulty | 'master';

export interface Candidate {
  label: string;
  action: Action;
  /** 기대값 (칩). 지금 시점 기준, 이미 낸 칩은 매몰 비용으로 본다 */
  ev: number;
  /** 최종 선택 확률 (블러핑·슬로우플레이 반영 후) */
  prob: number;
}

/** 디버그 패널에 그대로 보여 주는 결정 근거 */
export interface Rationale {
  difficulty: Difficulty;
  street: PlayerView['street'];
  equity: number;
  /** 노이즈를 넣기 전 추정값 (쉬움·보통은 일부러 부정확하게 만든다) */
  rawEquity: number;
  samples: number;
  opponentModel: 'random' | 'range';
  /** 상대 레인지를 좁힌 기준 (상위 몇 %) */
  rangeTop: number | null;
  /** 콜 금액 / (팟 + 콜 금액) */
  potOdds: number;
  callAmount: number;
  pot: number;
  /** 상대가 베팅에 폴드할 경향 추정 (어려움만 학습) */
  foldTendency: number;
  candidates: Candidate[];
  chosen: string;
  flags: { bluff: boolean; slowplay: boolean };
  note: string;
}

export interface Decision {
  action: Action;
  rationale: Rationale;
}

export interface AIPlayer {
  readonly difficulty: Difficulty;
  decide(view: PlayerView): Decision;
  /** 핸드가 끝나면 그 핸드의 행동 기록으로 상대 성향을 갱신한다 (볼 수 있는 정보만 사용) */
  observe(log: readonly LoggedAction[], aiSeat: Seat): void;
}
