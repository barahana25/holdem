import type { MView } from '../multi';
import { createRng, deriveSeed } from '../rng';
import { sampleIndex, softmax } from './math';
import { getMultiPolicy, multiChoices, multiInfoKey, type MultiActionSet, type MultiPolicy } from './multiPolicy';
import { evaluateMultiRollouts } from './multiRollout';
import { evaluateMultiChoices } from './multiSearch';
export { evaluateMultiChoices, multiShowdownValue } from './multiSearch';

export interface MultiMasterOptions {
  samples?: number;
  policy?: MultiPolicy | null;
  version?: 'v1' | 'v2';
  rolloutSamples?: number;
  rolloutWeight?: number;
  responseModel?: 'rank' | 'potential';
  actionSet?: MultiActionSet;
  policyMode?: 'legacy' | 'blend' | 'policy';
  blendWeight?: number;
  evGuard?: boolean;
}
export function createMultiMaster(seed: string, opts: MultiMasterOptions = {}) {
  const policyMode = opts.policyMode ?? 'legacy';
  const blendWeight = opts.blendWeight ?? 0.25;
  if (!['legacy', 'blend', 'policy'].includes(policyMode) || !Number.isFinite(blendWeight) || blendWeight < 0 || blendWeight > 1) throw new Error('전략 결합 설정 오류');
  const version = opts.version ?? 'v2';
  const rng = createRng(deriveSeed(seed, 'multi-master-v1'));
  const stats = { decisions: 0, learned: 0, searched: 0, rollouts: 0, policyMisses: 0, suppressedActions: 0, policyShift: 0 };
  // A separate stream preserves the v1 random decisions for paired comparisons.
  const rolloutRng = createRng(deriveSeed(seed, 'multi-rollout-v2'));
  return {
    difficulty: 'master' as const,
    version,
    stats,
    decide(v: MView) {
      const n = v.inHand.filter(Boolean).length;
      if (n > 10) throw new Error('최강 AI는 최대 10인 방에서 사용할 수 있습니다');
      const policy = opts.policy === undefined ? getMultiPolicy() : opts.policy;
      const actionSet = opts.actionSet ?? policy?.actionSet ?? 'legacy';
      if (policy && actionSet !== (policy.actionSet ?? 'legacy')) throw new Error('학습표와 베팅 후보 설정이 다릅니다');
      const choices = multiChoices(v, actionSet);
      stats.decisions++;
      if (choices.length === 1) return choices[0]!.action;
      const found = policy?.players.includes(n) ? policy.entries.get(multiInfoKey(v, choices, policy.version)) : undefined;
      const entry = found && found.visits >= 8 && found.probs.length === choices.length ? found : undefined;
      if (!entry && policy) stats.policyMisses++;
      // Policy-only means direct table sampling where covered, with explicit
      // calculation fallback on missing states (reported, never silently uniform).
      if (policyMode === 'policy' && entry) {
        stats.learned++;
        return choices[sampleIndex(entry.probs, rng)]!.action;
      }
      const ev = evaluateMultiChoices(v, rng, opts.samples ?? 512, choices, undefined,
        version === 'v2' && opts.responseModel === 'potential', version === 'v2');
      if (version === 'v2' && (opts.rolloutSamples ?? 0) > 0 && v.board.length > 0) {
        const future = evaluateMultiRollouts(v, rolloutRng, choices, opts.rolloutSamples ?? 64);
        const weight = opts.rolloutWeight ?? 0.35;
        for (let i = 0; i < ev.length; i++) ev[i] = (1 - weight) * ev[i]! + weight * future[i]!;
        stats.rollouts++;
      }
      stats.searched++;
      const pot = v.pot + v.bets.reduce((a, b) => a + b, 0);
      const scale = Math.max(v.bb * 0.15, pot * 0.025);
      const base = softmax(ev.map((x) => x / scale), 1);
      // Sparse/immature tables must not override a clearly superior chip-EV choice.
      if (entry) {
        const before = base.slice();
        const best = Math.max(...ev);
        const weight = Math.min(0.5, entry.visits / (entry.visits + 200));
        for (let i = 0; i < base.length; i++) {
          if (policyMode === 'blend') base[i] = (1 - blendWeight) * base[i]! + blendWeight * entry.probs[i]!;
          else base[i]! *= (1 - weight) + weight * entry.probs[i]! * choices.length;
          if ((opts.evGuard ?? policyMode === 'legacy') && ev[i]! < best - 3 * scale) {
            if (entry.probs[i]! > 0) stats.suppressedActions++;
            base[i] = 0;
          }
        }
        const total = base.reduce((a, b) => a + b, 0);
        for (let i = 0; i < base.length; i++) base[i]! /= total;
        stats.policyShift += before.reduce((sum, x, i) => sum + Math.abs(x - base[i]!), 0) / 2;
        stats.learned++;
      }
      return choices[sampleIndex(base, rng)]!.action;
    },
  };
}
