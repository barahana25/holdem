import type { Card } from '../cards';
import { evaluateFast } from './fast';
import { bestFiveNaive } from './naive';
import type { HandScore } from './score';

export * from './score';
export { evaluateFast } from './fast';
export { evaluate5, evaluateNaive, bestFiveNaive } from './naive';

/** 실사용 판별기 (D-005) */
export const evaluate = evaluateFast;

/** 쇼다운 강조 표시용: 실제로 쓰인 5장. 핸드당 한 번만 부르므로 단순 탐색으로 충분하다 */
export function bestFive(cards: readonly Card[]): { score: HandScore; five: Card[] } {
  return bestFiveNaive(cards);
}

/** 1 = hero 승, -1 = villain 승, 0 = 무승부 */
export function compareHands(hero: readonly Card[], villain: readonly Card[], board: readonly Card[]): 1 | -1 | 0 {
  const a = evaluate([...hero, ...board]);
  const b = evaluate([...villain, ...board]);
  return a > b ? 1 : a < b ? -1 : 0;
}
