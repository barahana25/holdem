import type { Action, LoggedAction, Street } from '../game';

// AI 코치 (확장 문제 ②): 사람이 행동한 시점마다 기대값을 평가하고 약점을 모은다 (D-028)

/** 약점 범주. 한 결정에는 최대 하나만 붙는다 */
export type MistakeTag =
  | 'loose-call' // 팟 오즈보다 낮은 승률로 콜
  | 'tight-fold' // 이득인 콜·레이즈를 두고 폴드
  | 'passive' // 강한 패를 체크·콜로만
  | 'aggressive' // 약한 패로 베팅·레이즈
  | 'sizing'; // 베팅·레이즈는 맞았지만 크기가 손해

/**
 * 판정 (체스 복기식, D-031)
 *  탁월 brilliant: 최선이면서 겉보기와 다른 선택(레인지를 읽은 폴드, 히어로 콜, +EV 블러핑, 얇은 밸류 베팅)
 *  최선 best: 코치가 꼽은 최선과 같은 선택  ·  훌륭 excellent: 심각도 < 0.1  ·  좋음 good: < 0.25
 *  부정확 inaccuracy: < 1  ·  실수 mistake: < 2.5  ·  블런더 blunder: ≥ 2.5
 */
export type Verdict = 'brilliant' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface OptionReview {
  label: string;
  action: Action;
  /** 기대값 (칩) */
  ev: number;
  /** 코치 기준으로 추천하지 않는 선택 (리레이즈 문턱·깊은 스택 올인) */
  gated: boolean;
}

export interface DecisionReview {
  /** HandRecord.actions 안의 위치 */
  actionIndex: number;
  street: Street;
  taken: LoggedAction;
  takenLabel: string;
  /** 코치가 추정한 승률 (상대 레인지 기준, 어려움 AI와 같은 모델) */
  equity: number;
  rangeTop: number;
  potOdds: number;
  callAmount: number;
  pot: number;
  bb: number;
  options: OptionReview[];
  evTaken: number;
  evBest: number;
  bestLabel: string;
  /** (최선 EV − 선택 EV) / BB. 0 이상 (심각도 계산용) */
  lossBB: number;
  /** 같은 손실을 칩으로 (화면 표시용, D-045) */
  loss: number;
  /** 같은 손실을 그 시점 팟 크기로 나눈 값 (작은 팟의 큰 실수를 놓치지 않기 위해) */
  lossPot: number;
  /** 심각도 = max(lossBB/2, lossPot/0.2). 1 = 실수 문턱, 2.5 = 큰 실수 */
  severity: number;
  verdict: Verdict;
  /** 선택이 코치의 최선과 같은가 (EV 차이 0.02BB 이내) */
  isBest: boolean;
  /** 결정 정확도 0~100 = 100·e^(−0.5·severity). 핸드·전체 정확도는 이 값의 평균 */
  accuracy: number;
  tag: MistakeTag | null;
  /** 모델이 믿을 만하게 평가하지 못하는 선택(깊은 스택 올인·문턱 밖 리레이즈)이면 이유 */
  caveat: string | null;
  /** 한 줄 설명 */
  note: string;
  /** 복기용 서술 (D-032): 그 시점의 상황 */
  situation: string;
  /** 판단 근거: 승률 vs 팟 오즈, 왜 그 선택이 최선인가 */
  reasoning: string;
  /** 정당성 판정 문장: "정당한 선택" 또는 "X 대신 Y가 nBB 더 좋았다" */
  justification: string;
  /** 결과 참고: 그 시점에 실제 상대 패가 내 패보다 강했는가 (판정에는 쓰지 않는다). 다인원에서 상대 카드를 모르면 null */
  oppAhead: boolean | null;
}

export interface HandReview {
  handId: string;
  handNo: number;
  startedAt: number;
  decisions: DecisionReview[];
  /** 결정별 손실 합 (BB) */
  lossBB: number;
  /** 결정별 손실 합 (칩) */
  loss: number;
  /** 결정별 심각도 합 (점수의 근거) */
  severity: number;
  /** 0~100. 결정이 없던 핸드는 null */
  score: number | null;
  /** 결정 정확도 평균 (체스 복기의 정확도). 결정이 없으면 null */
  accuracy: number | null;
  /** 가장 손실이 큰 결정 */
  worst: DecisionReview | null;
  /** 핸드 끝에 보여 줄 한 줄 코멘트 */
  headline: string;
}

export interface TagStat {
  tag: MistakeTag;
  count: number;
  lossBB: number;
  /** 칩 단위 손실 */
  loss: number;
  /** 전체 손실 중 비율 */
  share: number;
}

export interface StreetStat {
  street: Street;
  decisions: number;
  lossBB: number;
  avgLossBB: number;
  loss: number;
  avgLoss: number;
  mistakes: number;
}

export interface Weakness extends TagStat {
  title: string;
  advice: string;
  /** 대표 사례 (손실 큰 순) */
  examples: { handId: string; handNo: number; decision: DecisionReview }[];
}

export interface CoachReport {
  handsReviewed: number;
  /** 결정이 하나 이상 있던 핸드 */
  handsScored: number;
  decisions: number;
  avgScore: number | null;
  /** 전체 결정의 정확도 평균 */
  avgAccuracy: number | null;
  totalLossBB: number;
  /** 100핸드당 손실 BB (bb/100) */
  lossPer100: number | null;
  /** 칩 단위 손실 합과 100핸드당 손실 (화면용, D-045) */
  totalLoss: number;
  lossPer100Chips: number | null;
  verdictCounts: Record<Verdict, number>;
  byTag: TagStat[];
  byStreet: StreetStat[];
  /** 시간순 핸드 점수와 최근 10핸드 이동 평균 */
  scoreSeries: { handId: string; handNo: number; startedAt: number; score: number; rolling: number }[];
  worstDecisions: { handId: string; handNo: number; decision: DecisionReview }[];
  weaknesses: Weakness[];
  strengths: string[];
}
