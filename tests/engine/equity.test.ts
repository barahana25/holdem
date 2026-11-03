import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import { remainingCards } from '../../src/engine/deck';
import { compareHands } from '../../src/engine/evaluator';
import { choose, ExactEquity, exactEquity, exactVsRandom, monteCarloEquity } from '../../src/engine/equity';

const c = parseCards;

describe('관전 시점 완전 탐색', () => {
  it('턴: 손으로 센 아웃츠와 같다 — 9♠8♠ vs A♥A♦, 보드 7♠6♦2♣K♥ → T 4장 + 5 4장 = 8/44', () => {
    const r = exactEquity(c('9s 8s'), c('Ah Ad'), c('7s 6d 2c Kh'));
    expect(r.n).toBe(44);
    expect(r.win).toBeCloseTo(8 / 44, 12);
    expect(r.tie).toBe(0);
    expect(r.exhaustive).toBe(true);
    expect(r.se).toBe(0);
  });

  it('리버: 결과가 하나로 정해진다', () => {
    const r = exactEquity(c('As Ks'), c('Qh Qd'), c('2c 7d 9h Jc 3s'));
    expect(r.n).toBe(1);
    expect(r.lose).toBe(1);
  });

  it('플랍: 990가지 보드를 단순 루프로 비교한 결과와 같다', () => {
    const hero = c('Ah Kh');
    const villain = c('Qs Qc');
    const board = c('Qh 7h 2c');
    const rest = remainingCards([...hero, ...villain, ...board]);
    let w = 0, t = 0, n = 0;
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++) {
        const res = compareHands(hero, villain, [...board, rest[i]!, rest[j]!]);
        n++;
        if (res > 0) w++;
        else if (res === 0) t++;
      }
    const r = exactEquity(hero, villain, board);
    expect(r.n).toBe(990);
    expect(r.n).toBe(n);
    expect(r.win).toBeCloseTo(w / n, 12);
    expect(r.tie).toBeCloseTo(t / n, 12);
  });

  it('프리플랍: C(48,5) = 1,712,304가지를 모두 나열하고, 양쪽을 바꾸면 승패가 뒤집힌다', () => {
    const a = new ExactEquity(c('As Ks'), c('Qh Qd'), []);
    expect(a.total).toBe(1_712_304);
    const ra = a.runAll();
    expect(ra.n).toBe(1_712_304);
    const rb = exactEquity(c('Qh Qd'), c('As Ks'), []);
    expect(rb.win).toBeCloseTo(ra.lose, 12);
    expect(rb.tie).toBeCloseTo(ra.tie, 12);
    expect(ra.win + ra.tie + ra.lose).toBeCloseTo(1, 12);
    // 잘 알려진 매치업: QQ가 AKs보다 약간 유리 (대략 46:54)
    expect(ra.equity).toBeGreaterThan(0.44);
    expect(ra.equity).toBeLessThan(0.48);
  }, 30_000);

  it('조합 수 계산', () => {
    expect(choose(48, 5)).toBe(1_712_304);
    expect(choose(47, 2)).toBe(1081);
    expect(choose(5, 6)).toBe(0);
  });
});

describe('플레이어 시점 완전 탐색 (벤치마크 참값)', () => {
  it('리버: 상대 조합 C(45,2) = 990가지를 단순 루프와 비교', () => {
    const hero = c('Ad Qc');
    const board = c('As 7h 4d 9s 2c');
    const rest = remainingCards([...hero, ...board]);
    let w = 0, t = 0, n = 0;
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++) {
        const res = compareHands(hero, [rest[i]!, rest[j]!], board);
        n++;
        if (res > 0) w++;
        else if (res === 0) t++;
      }
    const r = exactVsRandom(hero, board);
    expect(r.n).toBe(990);
    expect(r.win).toBeCloseTo(w / n, 12);
    expect(r.tie).toBeCloseTo(t / n, 12);
  });

  it('턴·플랍: 나열 개수 = 상대 조합 × 남은 보드', () => {
    expect(exactVsRandom(c('Jc Tc'), c('9c 8d 2h 3s')).n).toBe(choose(46, 2) * 44);
    expect(exactVsRandom(c('Ah Kh'), c('Qh 7h 2c')).n).toBe(choose(47, 2) * choose(45, 2));
  }, 30_000);

  it('넛(로열)은 무조건 이긴다', () => {
    expect(exactVsRandom(c('Ah Kh'), c('Qh Jh Th 2c 3d')).win).toBe(1);
  });
});

describe('몬테카를로', () => {
  it('같은 시드면 같은 결과', () => {
    const a = monteCarloEquity({ hero: c('As Ah'), board: [], seed: 's', iterations: 5000 });
    const b = monteCarloEquity({ hero: c('As Ah'), board: [], seed: 's', iterations: 5000 });
    expect(a).toEqual(b);
  });

  it('완전 탐색 참값의 95% 신뢰구간(넉넉히 4σ) 안으로 수렴한다', () => {
    const cases: [string, string][] = [
      ['Ah Kh', 'Qh 7h 2c'],
      ['9s 9d', '9h 5c 2d'],
      ['Jc Tc', '9c 8d 2h 3s'],
      ['Ad Qc', 'As 7h 4d 9s 2c'],
    ];
    for (const [hero, board] of cases) {
      const truth = exactVsRandom(c(hero), c(board));
      const mc = monteCarloEquity({ hero: c(hero), board: c(board), seed: hero, iterations: 40_000 });
      expect(Math.abs(mc.equity - truth.equity)).toBeLessThan(4 * mc.se);
      expect(mc.se).toBeLessThan(0.003);
    }
  }, 30_000);

  it('상대 카드를 고정하면 관전 시점 완전 탐색 값으로 수렴한다', () => {
    const truth = exactEquity(c('As Ks'), c('Qh Qd'), c('Qs 7c 2d'));
    const mc = monteCarloEquity({ hero: c('As Ks'), villain: c('Qh Qd'), board: c('Qs 7c 2d'), seed: 'v', iterations: 40_000 });
    expect(Math.abs(mc.equity - truth.equity)).toBeLessThan(4 * mc.se + 1e-9);
  });

  it('시행이 4배가 되면 표준오차가 약 절반이 된다 (1/√n)', () => {
    const se1 = monteCarloEquity({ hero: c('Kd Qd'), board: [], seed: 'a', iterations: 10_000 }).se;
    const se4 = monteCarloEquity({ hero: c('Kd Qd'), board: [], seed: 'b', iterations: 40_000 }).se;
    expect(se1 / se4).toBeGreaterThan(1.85);
    expect(se1 / se4).toBeLessThan(2.15);
  });
});

describe('다인원 몬테카를로', () => {
  it('상대가 많을수록 승률이 떨어진다 (AA: 1명 85%, 4명 ~56%, 9명 ~31%)', async () => {
    const { monteCarloEquity } = await import('../../src/engine/equity');
    const { parseCards } = await import('../../src/engine/cards');
    const aa = parseCards('As Ah');
    const e = (k: number) => monteCarloEquity({ hero: aa, board: [], opponents: k, seed: `mo${k}`, iterations: 30_000 }).equity;
    const [e1, e4, e9] = [e(1), e(4), e(9)];
    expect(e1).toBeGreaterThan(0.83);
    expect(e1).toBeLessThan(0.87);
    expect(e4).toBeGreaterThan(0.52);
    expect(e4).toBeLessThan(0.6);
    expect(e9).toBeGreaterThan(0.28);
    expect(e9).toBeLessThan(0.36);
  });

  it('opponents와 villain을 함께 주면 오류', async () => {
    const { MonteCarlo } = await import('../../src/engine/equity');
    const { parseCards } = await import('../../src/engine/cards');
    expect(() => new MonteCarlo({ hero: parseCards('As Ah'), board: [], villain: parseCards('Ks Kh'), opponents: 2 })).toThrow();
  });
});
