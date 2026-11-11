import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { abstractToAction, createAI, createCfrAI, replayAbstract, setCfrStrategy } from '../../src/engine/ai';
import { playMatch } from '../../src/engine/arena';
import { type AbsState, applyCode, BUCKETS, handStrength, initialState, legalCodes, postflopBucket, STACK_BUCKETS, stackBucketIndex, utility } from '../../src/engine/cfr/abstraction';
import { applyAction, createMatch, type MatchConfig, startHand, toPlayerView } from '../../src/engine/game';
import { createRng } from '../../src/engine/rng';
import { parseCards } from '../../src/engine/cards';
import { COMBOS, comboId, solveRiver } from '../../src/engine/cfr/river';
import { loadStrategy, STRATEGY_PATH } from '../../scripts/cfr/load';

// 학습한 헤즈업 AI (D-058): 추상 게임 규칙, 실제 게임 ↔ 추상 게임 번역, 전략표로 둘 때 늘 합법

describe('추상 게임 (학습기와 실전이 같이 쓰는 규칙)', () => {
  it('무작위로 끝까지 두어도 납입액은 스택 이하, 손익은 영합, 스트리트는 / 개수와 같다', () => {
    const rng = createRng('abs');
    for (const stack of STACK_BUCKETS) {
      for (let g = 0; g < 400; g++) {
        let s: AbsState = initialState(stack);
        let steps = 0;
        while (!s.end) {
          const codes = legalCodes(s);
          expect(codes.length).toBeGreaterThan(0);
          expect(codes).toContain('c');
          s = applyCode(s, codes[rng.int(codes.length)]!);
          expect(s.contrib[0]).toBeLessThanOrEqual(stack + 1e-9);
          expect(s.contrib[1]).toBeLessThanOrEqual(stack + 1e-9);
          expect(++steps).toBeLessThan(60);
        }
        expect(s.history.split('/').length - 1).toBe(s.street);
        for (const cmp of [-1, 0, 1]) expect(utility(s, 0, cmp) + utility(s, 1, cmp)).toBeCloseTo(0, 9);
        if (s.end === 'showdown') expect(s.contrib[0]).toBeCloseTo(s.contrib[1], 9);
      }
    }
  });

  it('레이즈 상한: 프리플랍 3번·이후 2번 넘게는 크기 레이즈가 없고 올인만 남는다', () => {
    let s = initialState(110);
    for (const c of ['2', '2', '2'] as const) s = applyCode(s, c);
    expect(legalCodes(s)).toEqual(['f', 'c', 'a']);
  });

  it('스택 구간: 로그 척도로 가장 가까운 학습 스택, 카드 묶음은 0..BUCKETS-1', () => {
    expect(STACK_BUCKETS[stackBucketIndex(100)]).toBe(110);
    expect(STACK_BUCKETS[stackBucketIndex(30)]).toBe(25);
    expect(STACK_BUCKETS[stackBucketIndex(3)]).toBe(8);
    const thr = Array.from({ length: BUCKETS - 1 }, (_, i) => (i + 1) / BUCKETS);
    expect(postflopBucket(0, thr)).toBe(0);
    expect(postflopBucket(1, thr)).toBe(BUCKETS - 1);
    // 같은 카드면 언제나 같은 값 (학습과 실전의 묶음이 같아야 한다)
    expect(handStrength([48, 49], [0, 5, 10])).toBe(handStrength([49, 48], [10, 0, 5]));
  });
});

describe('실제 게임 ↔ 추상 게임 번역', () => {
  it('추상 행동을 실제 금액으로 두면, 기록을 다시 번역했을 때 같은 추상 기록이 된다 (스택이 학습 스택과 같을 때)', () => {
    const config: MatchConfig = { startingStack: 40 * 500, blindLevels: [[250, 500]], handsPerLevel: null };
    const rng = createRng('roundtrip');
    let checked = 0;
    let same = 0;
    for (let g = 0; g < 150; g++) {
      let m = startHand(createMatch(config, `rt-${g}`)).state;
      let expected: AbsState = initialState(40);
      while (!m.hand!.result) {
        const seat = m.hand!.toAct!;
        const view = toPlayerView(m, seat);
        const s = replayAbstract(view, 40);
        checked++;
        if (s && s.history === expected.history) same++;
        if (!s) break;
        const codes = legalCodes(s);
        const code = codes[rng.int(codes.length)]!;
        m = applyAction(m, seat, abstractToAction(code, view).action).state;
        expected = applyCode(expected, code);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(same / checked).toBeGreaterThan(0.99);
  });

  it('전략표가 없으면 계산 AI가 대신 두고, 매치는 합법 행동만으로 끝난다', () => {
    setCfrStrategy(null);
    const ai = createCfrAI('none');
    const r = playMatch([ai, createAI('normal', 'n')], 'no-table', { maxHands: 60 });
    expect(r.hands).toBeGreaterThan(0);
    expect(ai.stats.fallback).toBe(ai.stats.decisions);
  });
});

describe.skipIf(!existsSync(STRATEGY_PATH))('학습한 전략표로 대전', () => {
  it('어려움 AI와 여러 매치: 불법 행동 없이 끝나고 대부분의 결정을 전략표로 둔다', () => {
    loadStrategy();
    let decisions = 0;
    let fromTable = 0;
    for (let i = 0; i < 6; i++) {
      const cfr = createCfrAI(`t${i}`);
      const hard = createAI('hard', `h${i}`);
      playMatch(i % 2 ? [cfr, hard] : [hard, cfr], `vs-${i}`, { maxHands: 120 });
      decisions += cfr.stats.decisions;
      fromTable += cfr.stats.fromTable;
    }
    setCfrStrategy(null);
    expect(decisions).toBeGreaterThan(100);
    expect(fromTable / decisions).toBeGreaterThan(0.7);
  }, 120_000);
});

describe('리버 실시간 풀이 (D-059)', () => {
  const board = parseCards('Ks 7d 2c 9h 4s');
  const only = (hands: string[]) => {
    const r = new Float64Array(1326);
    for (const h of hands) {
      const [a, b] = parseCards(h);
      r[comboId(a!, b!)] = 1;
    }
    return r;
  };
  const nuts = ['Kh Kd', 'Kc Kd', 'Kh Kc'];
  const air = ['6h 5h', '6c 5c', '3h 3d', 'Qh Jh', 'Jc Th'];
  const catchers = ['Ah Kc', 'Ad Kd', 'Qs Ks', 'Ac Kh'];

  it('넛과 블러핑 패가 섞인 쪽의 넛은 베팅, 아무것도 없는 패는 팟 베팅에 접는다, 확률 합은 1', () => {
    // 넛만 있으면 상대가 절대 콜하지 않아 베팅과 체크가 똑같다 — 그래서 블러핑 패를 섞은 양극화 분포로 본다
    const r = solveRiver({ board, potEach: 2000, stack: 20000, bb: 500, first: 1, ranges: [only(catchers), only([...nuts, ...air])], path: [], iterations: 300 })!;
    const kk = r.strategy(comboId(...(parseCards('Kh Kd') as [number, number])));
    expect(kk.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(kk[0]).toBeLessThan(0.2); // 0번 = 체크
    const facing = solveRiver({ board, potEach: 2000, stack: 20000, bb: 500, first: 1, ranges: [only(air), only(nuts)], path: [{ kind: 'raise', to: 4000 }], iterations: 300 })!;
    expect(facing.actions[0]!.kind).toBe('fold');
    expect(facing.strategy(comboId(...(parseCards('6h 5h') as [number, number])))[0]).toBeGreaterThan(0.95);
  });

  it('상대가 낸 금액이 트리에 없으면 그대로 끼워 넣고 그 자리에서 푼다', () => {
    const uni = new Float64Array(1326);
    COMBOS.forEach(([a, b], i) => (uni[i] = board.includes(a) || board.includes(b) ? 0 : 1));
    const r = solveRiver({ board, potEach: 2000, stack: 20000, bb: 500, first: 1, ranges: [uni, uni], path: [{ kind: 'raise', to: 2750 }], iterations: 60 })!;
    expect(r.actions.map((a) => a.kind)).toEqual(expect.arrayContaining(['fold', 'call', 'raise']));
    const s = r.strategy(comboId(...(parseCards('Ah Kc') as [number, number])));
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});

describe.skipIf(!existsSync(STRATEGY_PATH))('최강 + 리버 실시간 풀이로 대전', () => {
  it('불법 행동 없이 끝나고 리버에서 실제로 풀이를 쓴다', () => {
    loadStrategy();
    const me = createCfrAI('s', undefined, { search: true, iterations: 60 });
    playMatch([me, createAI('hard', 'h')], 'search-match', { maxHands: 60 });
    setCfrStrategy(null);
    expect(me.stats.searched).toBeGreaterThan(0);
  }, 120_000);
});
