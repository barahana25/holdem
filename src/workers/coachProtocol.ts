import type { HandReview } from '../engine/coach';
import type { AnyHandRecord } from '../engine/records';

// main ↔ coach.worker 메시지 형식. 핸드마다 결과를 하나씩 돌려줘 진행률을 보일 수 있다.

export interface CoachReviewRequest {
  type: 'review';
  jobId: number;
  hands: AnyHandRecord[];
}

export interface CoachCancelRequest {
  type: 'cancel';
  jobId: number;
}

export type CoachRequest = CoachReviewRequest | CoachCancelRequest;

export type CoachResponse =
  | { jobId: number; type: 'review'; review: HandReview; index: number; total: number }
  | { jobId: number; type: 'done' }
  | { jobId: number; type: 'error'; error: string };
