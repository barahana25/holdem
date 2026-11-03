import type { Rng } from '../rng';

/** 팟 오즈: 콜하려면 필요한 최소 승률 = C / (P + C) */
export function potOdds(pot: number, call: number): number {
  return call <= 0 ? 0 : call / (pot + call);
}

/** 콜의 기대값: e·(P + C) − C */
export function evCall(equity: number, pot: number, call: number): number {
  return equity * (pot + call) - call;
}

/**
 * 레이즈의 기대값 (향후 스트리트를 무시한 1단계 근사)
 *   상대가 폴드(f): 지금 팟 P를 가져간다
 *   상대가 콜(1−f): 승률 e_c로 (P + 내 추가 금액 + 상대 콜 금액)을 다투고 내 추가 금액을 낸다
 */
export function evRaise(args: { foldProb: number; equityWhenCalled: number; pot: number; myAdd: number; oppCall: number }): number {
  const { foldProb: f, equityWhenCalled: e, pot, myAdd, oppCall } = args;
  return f * pot + (1 - f) * (e * (pot + myAdd + oppCall) - myAdd);
}

/** 기대값 → 확률. temperature가 낮을수록 가장 좋은 행동에 몰린다 */
export function softmax(values: readonly number[], temperature: number): number[] {
  const t = Math.max(temperature, 1e-6);
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp((v - max) / t));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((x) => x / sum);
}

export function sampleIndex(probs: readonly number[], rng: Rng): number {
  let r = rng.next();
  for (let i = 0; i < probs.length; i++) {
    r -= probs[i]!;
    if (r < 0) return i;
  }
  return probs.length - 1;
}

/** 표준 정규 난수 (Box–Muller) */
export function gaussian(rng: Rng): number {
  const u = Math.max(rng.next(), 1e-12);
  const v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
