import type { Card } from '../engine/cards';
import type { EquityResult } from '../engine/equity';

// main ↔ equity.worker 메시지 형식 (architecture.md 4.4)

export interface EquityStartRequest {
  type: 'start';
  jobId: number;
  /** player = 상대 카드 모름(몬테카를로), exact = 양쪽 공개(완전 탐색) */
  mode: 'player' | 'exact';
  hero: Card[];
  villain?: Card[];
  /** 플레이어 시점의 무작위 상대 수 (다인원, 기본 1) */
  opponents?: number;
  board: Card[];
  /** 몬테카를로 최대 시행 수 */
  maxIterations?: number;
  /** 95% 신뢰구간 반폭이 이보다 작아지면 조기 종료 (예: 0.005 = 0.5%p) */
  targetHalfWidth?: number;
  seed: string;
}

export interface EquityCancelRequest {
  type: 'cancel';
  jobId: number;
}

export type EquityRequest = EquityStartRequest | EquityCancelRequest;

export interface EquityProgress extends EquityResult {
  jobId: number;
  done: boolean;
  /** 0~1 (완전 탐색은 나열 비율, 몬테카를로는 최대 시행 대비) */
  progress: number;
  elapsedMs: number;
}
