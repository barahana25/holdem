/** 승·무·패 비율과 지분(equity = win + tie / 2) */
export interface EquityResult {
  win: number;
  tie: number;
  lose: number;
  equity: number;
  /** 시행(또는 나열한 경우) 수 */
  n: number;
  /** equity의 표준오차. 완전 탐색이면 0 */
  se: number;
  /** 95% 신뢰구간 반폭 = 1.96 · se */
  halfWidth: number;
  exhaustive: boolean;
}

/** 승·무·패 횟수 누적기 */
export class Tally {
  wins = 0;
  ties = 0;
  losses = 0;

  get n(): number {
    return this.wins + this.ties + this.losses;
  }

  add(hero: number, villain: number): void {
    if (hero > villain) this.wins++;
    else if (hero < villain) this.losses++;
    else this.ties++;
  }

  result(exhaustive: boolean): EquityResult {
    const n = this.n;
    if (n === 0) return { win: 0, tie: 0, lose: 0, equity: 0, n: 0, se: 0, halfWidth: 0, exhaustive };
    const win = this.wins / n;
    const tie = this.ties / n;
    const equity = win + tie / 2;
    // 한 번의 시행 결과 x ∈ {1, 0.5, 0}의 분산 → 평균의 표준오차
    const variance = win + tie / 4 - equity * equity;
    const se = exhaustive ? 0 : Math.sqrt(Math.max(variance, 0) / n);
    return { win, tie, lose: this.losses / n, equity, n, se, halfWidth: 1.96 * se, exhaustive };
  }
}
