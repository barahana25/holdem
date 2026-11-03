import type { Card } from '../cards';
import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import { type EquityResult, Tally } from './types';

// 완전 탐색 승률

/** n개 중 k개를 고르는 조합 수 */
export function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/**
 * 관전 시점: 양쪽 홀카드를 모두 알 때 남은 보드를 전부 나열한다.
 * step()마다 "첫 번째로 추가되는 카드" 하나에 해당하는 묶음을 처리하므로
 * Worker가 묶음 사이에 진행률을 보내고 취소를 받을 수 있다.
 */
export class ExactEquity {
  private readonly tally = new Tally();
  private readonly rest: Card[];
  private readonly missing: number;
  private readonly hb = new Int32Array(7);
  private readonly vb = new Int32Array(7);
  private next = 0;
  readonly total: number;

  constructor(hero: readonly Card[], villain: readonly Card[], board: readonly Card[]) {
    if (hero.length !== 2 || villain.length !== 2) throw new Error('홀카드는 2장씩');
    this.rest = remainingCards([...hero, ...villain, ...board]);
    this.missing = 5 - board.length;
    this.total = choose(this.rest.length, this.missing);
    this.hb.set([hero[0]!, hero[1]!, ...board]);
    this.vb.set([villain[0]!, villain[1]!, ...board]);
  }

  get done(): boolean {
    return this.missing === 0 ? this.tally.n > 0 : this.next > this.rest.length - this.missing;
  }

  get processed(): number {
    return this.tally.n;
  }

  /** 다음 묶음 처리. 끝났으면 false */
  step(): boolean {
    if (this.done) return false;
    const { hb, vb, rest, tally } = this;
    const base = 7 - this.missing;

    if (this.missing === 0) {
      tally.add(evaluateFast(hb, 7), evaluateFast(vb, 7));
      return false;
    }

    const first = this.next++;
    hb[base] = vb[base] = rest[first]!;
    // 남은 missing-1장을 first 뒤쪽에서 고른다 (재귀 대신 깊이별 루프)
    const fill = (depth: number, from: number): void => {
      if (depth === 7) {
        tally.add(evaluateFast(hb, 7), evaluateFast(vb, 7));
        return;
      }
      for (let i = from; i <= rest.length - (7 - depth); i++) {
        hb[depth] = vb[depth] = rest[i]!;
        fill(depth + 1, i + 1);
      }
    };
    fill(base + 1, first + 1);
    return !this.done;
  }

  runAll(): EquityResult {
    while (this.step());
    return this.result();
  }

  result(): EquityResult {
    return this.tally.result(true);
  }
}

export function exactEquity(hero: readonly Card[], villain: readonly Card[], board: readonly Card[]): EquityResult {
  return new ExactEquity(hero, villain, board).runAll();
}

/**
 * 플레이어 시점 완전 탐색: 상대 2장 × 남은 보드를 모두 나열 (플랍 이후만 현실적)
 * 몬테카를로 오차 측정의 참값으로 쓴다 (D-012).
 * 내 점수는 보드에만 달려 있으므로 보드 조합별로 한 번만 계산해 재사용한다.
 */
export function exactVsRandom(hero: readonly Card[], board: readonly Card[]): EquityResult {
  const missing = 5 - board.length;
  if (missing > 2) throw new Error('플랍 이후에만 지원 (프리플랍은 약 21억 조합)');
  const rest = remainingCards([...hero, ...board]);
  const n = rest.length;
  const hb = new Int32Array(7);
  const vb = new Int32Array(7);
  hb.set([hero[0]!, hero[1]!, ...board]);
  vb.set([0, 0, ...board]);

  // heroScore[i * n + j] = rest[i], rest[j]가 보드에 추가될 때 내 점수 (i < j). missing=1이면 j 생략
  const heroScore = new Int32Array(missing === 2 ? n * n : Math.max(n, 1));
  if (missing === 2) {
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        hb[5] = rest[i]!;
        hb[6] = rest[j]!;
        heroScore[i * n + j] = evaluateFast(hb, 7);
      }
  } else if (missing === 1) {
    for (let i = 0; i < n; i++) {
      hb[6] = rest[i]!;
      heroScore[i] = evaluateFast(hb, 7);
    }
  } else heroScore[0] = evaluateFast(hb, 7);

  const tally = new Tally();
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      vb[0] = rest[a]!;
      vb[1] = rest[b]!;
      if (missing === 0) {
        tally.add(heroScore[0]!, evaluateFast(vb, 7));
      } else if (missing === 1) {
        for (let i = 0; i < n; i++) {
          if (i === a || i === b) continue;
          vb[6] = rest[i]!;
          tally.add(heroScore[i]!, evaluateFast(vb, 7));
        }
      } else {
        for (let i = 0; i < n; i++) {
          if (i === a || i === b) continue;
          vb[5] = rest[i]!;
          for (let j = i + 1; j < n; j++) {
            if (j === a || j === b) continue;
            vb[6] = rest[j]!;
            tally.add(heroScore[i * n + j]!, evaluateFast(vb, 7));
          }
        }
      }
    }
  return tally.result(true);
}
