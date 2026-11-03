import { describe, expect, it } from 'vitest';
import { cardToString, formatCard, parseCard, parseCards, rankOf, suitOf } from '../../src/engine/cards';
import { fullDeck, remainingCards, shuffledDeck } from '../../src/engine/deck';
import { createRng, deriveSeed } from '../../src/engine/rng';
import {
  ALL_STARTING_HANDS,
  comboCount,
  STARTING_HAND_GRID,
  startingHandCell,
  startingHandKey,
} from '../../src/engine/startingHands';

describe('카드 인코딩', () => {
  it('52장 모두 문자열 왕복이 된다', () => {
    for (const c of fullDeck()) expect(parseCard(cardToString(c))).toBe(c);
  });
  it('As = 51, 2c = 0', () => {
    expect(parseCard('As')).toBe(51);
    expect(parseCard('2c')).toBe(0);
    expect(rankOf(51)).toBe(12);
    expect(suitOf(51)).toBe(3);
  });
  it('여러 표기를 읽는다', () => {
    expect(parseCards('A♠ 10♥, Kd')).toEqual(parseCards('AsThKd'));
    expect(formatCard(parseCard('Th'))).toBe('10♥');
  });
  it('잘못된 카드와 중복을 거부한다', () => {
    expect(() => parseCard('1s')).toThrow();
    expect(() => parseCards('As Xs')).toThrow();
    expect(() => parseCards('As As')).toThrow();
  });
});

describe('난수와 덱', () => {
  it('같은 시드는 같은 순서, 다른 시드는 다른 순서', () => {
    const a = shuffledDeck(createRng('seed-1'));
    expect(shuffledDeck(createRng('seed-1'))).toEqual(a);
    expect(shuffledDeck(createRng('seed-2'))).not.toEqual(a);
    expect([...a].sort((x, y) => x - y)).toEqual(fullDeck());
  });
  it('파생 시드는 서로 다른 스트림이다', () => {
    const deck = createRng(deriveSeed('m', 'deck', 1)).nextU32();
    const ai = createRng(deriveSeed('m', 'ai', 1)).nextU32();
    expect(deck).not.toBe(ai);
  });
  it('셔플이 고르게 섞인다 (첫 카드 위치 분포 카이제곱)', () => {
    const rng = createRng('uniform');
    const counts = new Array(52).fill(0);
    const N = 52_000;
    for (let i = 0; i < N; i++) counts[shuffledDeck(rng)[0]!]++;
    const chi2 = counts.reduce((s, c) => s + (c - 1000) ** 2 / 1000, 0);
    // 자유도 51, 유의수준 0.001 임계값 ≈ 87.0
    expect(chi2).toBeLessThan(87);
  });
  it('remainingCards는 쓰인 카드를 뺀다', () => {
    const rest = remainingCards(parseCards('As Kd'));
    expect(rest).toHaveLength(50);
    expect(rest).not.toContain(parseCard('As'));
  });
});

describe('169 시작핸드', () => {
  it('키 생성', () => {
    expect(startingHandKey(parseCard('Kd'), parseCard('As'))).toBe('AKo');
    expect(startingHandKey(parseCard('Ks'), parseCard('As'))).toBe('AKs');
    expect(startingHandKey(parseCard('7h'), parseCard('7c'))).toBe('77');
  });
  it('격자 좌표와 키가 서로 일치하고 조합 수 합이 1326', () => {
    expect(new Set(ALL_STARTING_HANDS).size).toBe(169);
    STARTING_HAND_GRID.forEach((row, r) =>
      row.forEach((key, c) => expect(startingHandCell(key)).toEqual({ row: r, col: c })),
    );
    expect(ALL_STARTING_HANDS.reduce((s, k) => s + comboCount(k), 0)).toBe(1326);
    expect(STARTING_HAND_GRID[0]![1]).toBe('AKs');
    expect(STARTING_HAND_GRID[1]![0]).toBe('AKo');
  });
  it('52장의 모든 2장 조합이 169개 키로 빠짐없이 분류된다', () => {
    const seen = new Map<string, number>();
    for (let a = 0; a < 52; a++)
      for (let b = a + 1; b < 52; b++) {
        const k = startingHandKey(a, b);
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
    for (const k of ALL_STARTING_HANDS) expect(seen.get(k)).toBe(comboCount(k));
  });
});
