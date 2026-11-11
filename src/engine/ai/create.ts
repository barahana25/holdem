import { createCfrAI } from './cfr';
import { createCalcAI } from './strategy';
import type { AIPlayer, Difficulty } from './types';

/** 난이도에 맞는 AI: 쉬움·보통·어려움은 계산(D-013), 최강은 학습한 전략표(D-058) */
export function createAI(difficulty: Difficulty, seed: string): AIPlayer {
  // 최강: 전략표 (D-058). 리버 실시간 풀이(D-059)는 대전에서 이득이 확인되지 않아 기본으로 끈다
  return difficulty === 'master' ? createCfrAI(seed) : createCalcAI(difficulty, seed);
}
