import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import { Category, describeScore, evaluate, evaluateNaive, makeScore } from '../../src/engine/evaluator';

// 과제 문서(레벨3 3.3) "홀덤 게임 승패 비교 정확 예시" 10개.
// 문서와 실제 규칙이 다른 예시 1·5·7은 실제 규칙을 기대값으로 쓴다 (D-019).

const R = { '2': 0, '3': 1, '4': 2, '5': 3, '6': 4, '7': 5, '8': 6, '9': 7, T: 8, J: 9, Q: 10, K: 11, A: 12 } as const;

interface Example {
  name: string;
  board: string;
  a: string;
  b: string;
  aScore: number;
  bScore: number;
  winner: 'A' | 'B' | 'tie';
}

const examples: Example[] = [
  {
    name: '1. 같은 플러시에서 숫자로 갈리는 경우 — 문서 정정: A는 플러시가 아님(K♦ 포함), B 플러시 승',
    board: '2s 7s 9s Kd 3h',
    a: 'As 5c',
    b: 'Qs Js',
    aScore: makeScore(Category.HighCard, [R.A, R.K, R[9], R[7], R[5]]),
    bScore: makeScore(Category.Flush, [R.Q, R.J, R[9], R[7], R[2]]),
    winner: 'B',
  },
  {
    name: '2. 하이카드로 승부가 나는 경우',
    board: '2h 6d 9c Js 3d',
    a: 'Ac 8d',
    b: 'Ks Qd',
    aScore: makeScore(Category.HighCard, [R.A, R.J, R[9], R[8], R[6]]),
    bScore: makeScore(Category.HighCard, [R.K, R.Q, R.J, R[9], R[6]]),
    winner: 'A',
  },
  {
    name: '3. 같은 원페어에서 킥커로 갈리는 경우',
    board: '9d 4c 7h 2s 6c',
    a: 'As 9c',
    b: 'Kc 9h',
    aScore: makeScore(Category.OnePair, [R[9], R.A, R[7], R[6]]),
    bScore: makeScore(Category.OnePair, [R[9], R.K, R[7], R[6]]),
    winner: 'A',
  },
  {
    name: '4. 투페어 비교',
    board: '5h 5c 8d 2s 9c',
    a: 'Qs Qd',
    b: 'Js Jd',
    aScore: makeScore(Category.TwoPair, [R.Q, R[5], R[9]]),
    bScore: makeScore(Category.TwoPair, [R.J, R[5], R[9]]),
    winner: 'A',
  },
  {
    name: '5. 풀하우스 비교 — 문서 정정: B는 풀하우스가 아니라 투페어 K-9',
    board: 'As 9c 9s 5c 4d',
    a: 'Ah Ad',
    b: 'Kc Kd',
    aScore: makeScore(Category.FullHouse, [R.A, R[9]]),
    bScore: makeScore(Category.TwoPair, [R.K, R[9], R.A]),
    winner: 'A',
  },
  {
    name: '6. 같은 스트레이트 무승부',
    board: '8s 7h 6d 5c Ks',
    a: '9s 2c',
    b: '9h Qd',
    aScore: makeScore(Category.Straight, [R[9]]),
    bScore: makeScore(Category.Straight, [R[9]]),
    winner: 'tie',
  },
  {
    name: '7. 스트레이트 vs 플러시 — 문서 정정: B 플러시는 A-8-7-6-3 (K♦ 제외)',
    board: '8s 7s 6s 5c Kd',
    a: '9h 2d',
    b: 'As 3s',
    aScore: makeScore(Category.Straight, [R[9]]),
    bScore: makeScore(Category.Flush, [R.A, R[8], R[7], R[6], R[3]]),
    winner: 'B',
  },
  {
    name: '8. 포카드 vs 풀하우스',
    board: 'Ks Kh Kd 7s 9c',
    a: 'Kc 2d',
    b: '7d 7h',
    aScore: makeScore(Category.Quads, [R.K, R[9]]),
    bScore: makeScore(Category.FullHouse, [R.K, R[7]]),
    winner: 'A',
  },
  {
    name: '9. 같은 풀하우스 비교 (트리플 우선)',
    board: 'Qs Qh 9s 9d 2c',
    a: 'Qd 5s',
    b: '9c As',
    aScore: makeScore(Category.FullHouse, [R.Q, R[9]]),
    bScore: makeScore(Category.FullHouse, [R[9], R.Q]),
    winner: 'A',
  },
  {
    name: '10. 같은 족보에서 최종 무승부 (브로드웨이)',
    board: 'Th Js Qd Kc Ah',
    a: '2s 3c',
    b: '4s 5c',
    aScore: makeScore(Category.Straight, [R.A]),
    bScore: makeScore(Category.Straight, [R.A]),
    winner: 'tie',
  },
];

describe('과제 문서 비교 예시 10개', () => {
  for (const ex of examples) {
    it(ex.name, () => {
      const board = parseCards(ex.board);
      const a = [...parseCards(ex.a), ...board];
      const b = [...parseCards(ex.b), ...board];

      for (const evaluator of [evaluate, evaluateNaive]) {
        const sa = evaluator(a);
        const sb = evaluator(b);
        expect(describeScore(sa)).toBe(describeScore(ex.aScore));
        expect(describeScore(sb)).toBe(describeScore(ex.bScore));
        expect(sa).toBe(ex.aScore);
        expect(sb).toBe(ex.bScore);
        const winner = sa > sb ? 'A' : sa < sb ? 'B' : 'tie';
        expect(winner).toBe(ex.winner);
      }
    });
  }
});
