import { describe, expect, it } from 'vitest';
import { cardToString, parseCards } from '../../src/engine/cards';
import {
  bestFive,
  Category,
  categoryOf,
  compareHands,
  describeScore,
  evaluate,
  evaluateNaive,
  handName,
  handRankLevel,
} from '../../src/engine/evaluator';

/** 두 판별기가 같은 값을 내는지 확인하며 점수를 돌려준다 */
function score(text: string): number {
  const cards = parseCards(text);
  const fast = evaluate(cards);
  expect(evaluateNaive(cards)).toBe(fast);
  return fast;
}

const win = (hero: string, villain: string, board: string) =>
  compareHands(parseCards(hero), parseCards(villain), parseCards(board));

describe('족보 10단계 판별', () => {
  const ladder: [string, string][] = [
    ['하이카드', 'Ah Jd 9c 7s 4h 3d 2c'],
    ['원페어', 'Ah Ad 9c 7s 4h 3d 2c'],
    ['투페어', 'Ah Ad 9c 9s 4h 3d 2c'],
    ['트리플', 'Ah Ad Ac 9s 4h 3d 2c'],
    ['스트레이트', '9h 8d 7c 6s 5h 2d 2c'],
    ['플러시', 'Ah Jh 9h 7h 4h 3d 2c'],
    ['풀하우스', 'Ah Ad Ac 9s 9h 3d 2c'],
    ['포카드', 'Ah Ad Ac As 9h 3d 2c'],
    ['스트레이트 플러시', '9h 8h 7h 6h 5h 2d 2c'],
    ['로열 스트레이트 플러시', 'Ah Kh Qh Jh Th 2d 2c'],
  ];
  it('이름과 순서가 과제 표와 같다', () => {
    const scores = ladder.map(([name, cards]) => {
      const s = score(cards);
      expect(handName(s)).toBe(name);
      return s;
    });
    for (let i = 1; i < scores.length; i++) expect(scores[i]!).toBeGreaterThan(scores[i - 1]!);
    expect(scores.map(handRankLevel)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('스트레이트 경계', () => {
  it('휠 A-2-3-4-5에서 A를 1로 취급한다', () => {
    const s = score('As 2d 3c 4h 5s 9d Jc');
    expect(categoryOf(s)).toBe(Category.Straight);
    expect(describeScore(s)).toBe('스트레이트 5 하이');
  });
  it('휠은 6 하이 스트레이트보다 약하다', () => {
    expect(score('As 2d 3c 4h 5s Jd Jc')).toBeLessThan(score('6s 2d 3c 4h 5s Jd Jc'));
  });
  it('6장이 이어지면 휠이 아니라 6 하이를 고른다', () => {
    expect(describeScore(score('As 2d 3c 4h 5s 6d Kc'))).toBe('스트레이트 6 하이');
  });
  it('7장 연속이면 가장 높은 스트레이트', () => {
    expect(describeScore(score('3s 4d 5c 6h 7s 8d 9c'))).toBe('스트레이트 9 하이');
  });
  it('Q-K-A-2-3은 스트레이트가 아니다 (A는 휠에서만 1)', () => {
    expect(categoryOf(score('Qs Kd Ac 2h 3s 8d 9c'))).toBe(Category.HighCard);
  });
  it('스틸 휠(5 하이 스트레이트 플러시)은 6 하이 스트레이트 플러시보다 약하다', () => {
    const steel = score('Ah 2h 3h 4h 5h Kd Kc');
    expect(describeScore(steel)).toBe('스트레이트 플러시 5 하이');
    expect(steel).toBeLessThan(score('2h 3h 4h 5h 6h Kd Kc'));
  });
  it('스트레이트와 플러시가 다른 카드로 이뤄지면 스트레이트 플러시가 아니라 플러시', () => {
    expect(categoryOf(score('5h 6h 7h 8h 9d 2h Kc'))).toBe(Category.Flush);
  });
  it('수트 6장 중 스트레이트 플러시를 찾는다', () => {
    expect(describeScore(score('4h 5h 6h 7h 8h Kh 2c'))).toBe('스트레이트 플러시 8 하이');
  });
});

describe('7장 중 최선의 5장', () => {
  it('같은 수트 6장이면 높은 5장으로 플러시', () => {
    expect(describeScore(score('Ah Kh 9h 7h 4h 2h 3c'))).toBe('플러시 A-K-9-7-4');
  });
  it('페어 3개 → 높은 두 페어 + 세 번째 페어 랭크가 킥커가 될 수 있다', () => {
    expect(describeScore(score('Kh Kd Qs Qc 5h 5d 4c'))).toBe('투페어 K-Q, 킥커 5');
  });
  it('트리플 2개 → 높은 트리플 + 낮은 트리플을 페어로', () => {
    expect(describeScore(score('9s 9h 9d 4c 4h 4s Ac'))).toBe('풀하우스 9-4');
  });
  it('트리플 + 페어 2개 → 높은 페어로 풀하우스', () => {
    expect(describeScore(score('7s 7h 7d Kc Kh Qs Qd'))).toBe('풀하우스 7-K');
  });
  it('포카드 + 트리플 → 포카드, 킥커는 남은 최고 랭크', () => {
    expect(describeScore(score('8s 8h 8d 8c Ks Kh Kd'))).toBe('포카드 8, 킥커 K');
  });
  it('bestFive는 실제로 쓰인 5장을 돌려준다', () => {
    const { five } = bestFive(parseCards('Ah Kh 9h 7h 4h 2h 3c'));
    expect(five.map(cardToString).sort()).toEqual(['4h', '7h', '9h', 'Ah', 'Kh'].sort());
  });
});

describe('킥커와 무승부', () => {
  it('보드에 포카드: 킥커가 갈라놓는다', () => {
    expect(win('As 3d', 'Qs Jd', 'Kh Kd Kc Ks 2h')).toBe(1);
  });
  it('보드에 포카드 + 보드 킥커가 가장 높으면 무승부', () => {
    expect(win('3s 2d', 'Js Td', 'Kh Kd Kc Ks Qh')).toBe(0);
  });
  it('보드 플레이(보드 5장이 최선)면 무승부', () => {
    expect(win('2c 3d', '4c 2h', 'Ah Kd Qs Jc 9h')).toBe(0);
  });
  it('카운터핏: 보드 투페어가 더 높으면 포켓 페어는 킥커만 남는다', () => {
    expect(win('3c 3d', 'Ah 4c', '9s 9h 5d 5c 2s')).toBe(-1);
  });
  it('플러시끼리는 다섯째 카드까지 비교', () => {
    // 보드 하트 4장: A-K-9-7-3 vs A-K-9-7-2
    expect(win('3h 2c', '2h 5c', 'Ah Kh 9h 7h 4c')).toBe(1);
  });
  it('원페어 킥커 셋째 장까지 비교', () => {
    expect(win('As 8d', 'Ac 7h', 'Ah 2s 5d 9c Jh')).toBe(1);
  });
  it('보드 스트레이트보다 한 칸 높은 스트레이트가 이긴다', () => {
    expect(win('Th 2c', '3d 2s', '5h 6d 7c 8s 9h')).toBe(1);
  });
  it('하이카드 다섯째 장까지 같으면 무승부 (여섯째 장은 무시)', () => {
    expect(win('3c 2d', '4c 2h', 'Ah Kd Qs Jc 8h')).toBe(0);
  });
});
