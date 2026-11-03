import type { Card } from '../cards';
import { remainingCards } from '../deck';
import { evaluateFast } from '../evaluator';
import { createRng, type Rng } from '../rng';
import { type EquityResult, Tally } from './types';

// 몬테카를로 승률 (D-012)
// 플레이어 시점: 상대 홀카드 2장 + 남은 보드를 남은 카드에서 무작위로 뽑는다.
// villain을 주면 상대 카드를 고정하고 보드만 뽑는다.
// run()을 여러 번 나눠 부를 수 있어 Worker에서 청크 단위로 진행 상황을 보낼 수 있다.

export interface MonteCarloInput {
  hero: readonly Card[];
  board: readonly Card[];
  villain?: readonly Card[];
  seed?: string;
  rng?: Rng;
}

export class MonteCarlo {
  private readonly tally = new Tally();
  private readonly rest: Card[];
  private readonly rng: Rng;
  private readonly heroBuf = new Int32Array(7);
  private readonly villainBuf = new Int32Array(7);
  /** 매 시행마다 뽑아야 하는 장수 */
  private readonly needVillain: boolean;
  private readonly boardMissing: number;
  private readonly boardKnown: number;

  constructor(input: MonteCarloInput) {
    const { hero, board, villain } = input;
    if (hero.length !== 2) throw new Error('hero는 2장이어야 한다');
    if (board.length > 5) throw new Error('보드는 최대 5장');
    this.rng = input.rng ?? createRng(input.seed ?? 'mc');
    this.rest = remainingCards([...hero, ...board, ...(villain ?? [])]);
    this.needVillain = !villain;
    this.boardKnown = board.length;
    this.boardMissing = 5 - board.length;

    // 고정 카드는 미리 채워 둔다: [홀 2장, 보드 5장]
    this.heroBuf[0] = hero[0]!;
    this.heroBuf[1] = hero[1]!;
    if (villain) {
      this.villainBuf[0] = villain[0]!;
      this.villainBuf[1] = villain[1]!;
    }
    board.forEach((c, i) => {
      this.heroBuf[2 + i] = c;
      this.villainBuf[2 + i] = c;
    });
  }

  run(iterations: number): void {
    const { rest, rng, heroBuf: hb, villainBuf: vb, tally } = this;
    const draw = (this.needVillain ? 2 : 0) + this.boardMissing;
    const len = rest.length;
    for (let it = 0; it < iterations; it++) {
      // 부분 Fisher–Yates: rest 앞쪽 draw장이 무작위 표본이 된다
      for (let i = 0; i < draw; i++) {
        const j = i + rng.int(len - i);
        const t = rest[i]!;
        rest[i] = rest[j]!;
        rest[j] = t;
      }
      let k = 0;
      if (this.needVillain) {
        vb[0] = rest[k++]!;
        vb[1] = rest[k++]!;
      }
      for (let i = this.boardKnown; i < 5; i++) {
        const c = rest[k++]!;
        hb[2 + i] = c;
        vb[2 + i] = c;
      }
      tally.add(evaluateFast(hb, 7), evaluateFast(vb, 7));
    }
  }

  result(): EquityResult {
    return this.tally.result(false);
  }
}

/** 동기 계산 한 번에 끝내기 (AI·테스트용) */
export function monteCarloEquity(input: MonteCarloInput & { iterations: number }): EquityResult {
  const mc = new MonteCarlo(input);
  mc.run(input.iterations);
  return mc.result();
}
