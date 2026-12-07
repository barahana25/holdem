import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { createMultiAI } from '../../src/engine/ai/multi';
import { createMultiMaster } from '../../src/engine/ai/multiMaster';
import { applyMultiAction, createMultiMatch, startMultiHand, toMultiView, type Action } from '../../src/engine/multi';
import { loadMultiPolicy } from '../../server/multiPolicy';
import type { CalcDifficulty } from '../../src/engine/ai/types';
import type { MultiActionSet } from '../../src/engine/ai/multiPolicy';
import type { MultiMasterOptions } from '../../src/engine/ai/multiMaster';

// npm run arena:multi -- --blocks=200 --players=all --opponents=hard --seed=eval-v1 --policy=learned
const arg = (name: string, fallback: string) => process.argv.find((s) => s.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const blocks = Number(arg('blocks', '100'));
const playerArg = arg('players', 'all');
const sizes = playerArg === 'all' ? [2, 3, 4, 5, 6, 7, 8, 9, 10] : playerArg.split(',').map(Number);
const opponent = arg('opponents', 'hard');
const seed = arg('seed', 'eval-v1');
const mode = arg('policy', 'learned');
const version = arg('version', 'v2');
const rolloutSamples = Number(arg('rollouts', '0'));
const rolloutWeight = Number(arg('weight', '0.35'));
const responseModel = arg('response', 'rank');
const actionSet = arg('actions', 'legacy') as MultiActionSet;
const policyMode = arg('mix', 'legacy') as NonNullable<MultiMasterOptions['policyMode']>;
const blendWeight = Number(arg('blend', '0.25'));
const evGuard = arg('ev-guard', policyMode === 'legacy' ? 'on' : 'off');
if (!Number.isSafeInteger(blocks) || blocks < 2 || sizes.some((n) => !Number.isInteger(n) || n < 2 || n > 10) || new Set(sizes).size !== sizes.length ||
  !['easy', 'normal', 'hard', 'mixed', 'calling', 'previous'].includes(opponent) || !['learned', 'search'].includes(mode) ||
  !['v1', 'v2'].includes(version) || !['rank', 'potential'].includes(responseModel) || !Number.isSafeInteger(rolloutSamples) || rolloutSamples < 0 || rolloutWeight < 0 || rolloutWeight > 1 || !Number.isFinite(rolloutWeight) ||
  !['legacy', 'expanded'].includes(actionSet) || !['legacy', 'blend', 'policy'].includes(policyMode) || !['on', 'off'].includes(evGuard) ||
  !Number.isFinite(blendWeight) || blendWeight < 0 || blendWeight > 1) throw new Error('평가 인수 오류');
const model = mode === 'learned' ? loadMultiPolicy(arg('model', '') || undefined) : null;
if (mode === 'learned' && !model) throw new Error('학습 전략표가 없습니다. train:multi 먼저 실행하세요');
const rows: unknown[] = [];
const candidateIdentity = createHash('sha256').update(JSON.stringify({ mode, version, responseModel, rolloutSamples, rolloutWeight,
  actionSet, policyMode, blendWeight, evGuard, modelSHA256: model?.sha256 ?? null })).digest('hex');
const report = { seed, blocks, opponent, mode, version, responseModel, rolloutSamples, rolloutWeight, actionSet, policyMode, blendWeight, evGuard,
  model, candidateIdentity, stackBB: 100, metric: 'chip BB/100; 95% normal CI clustered by deal/seat-rotation block', rows };
mkdirSync('results', { recursive: true });
const output = arg('output', `results/multi-${version}-${mode}-${opponent}-${playerArg}.json`);
for (const n of sizes) {
  const values: number[] = [];
  const decisionMs: number[] = [];
  let decisions = 0, learned = 0, policyMisses = 0, suppressedActions = 0, policyShift = 0;
  const started = performance.now();
  let lastLog = started;
  for (let block = 0; block < blocks; block++) {
    let sum = 0;
    // Same shuffled deck/button with the hero in every seat. CI uses block means,
    // never treats these correlated seat rotations as independent observations.
    for (let hero = 0; hero < n; hero++) {
      let m = startMultiHand(createMultiMatch({ startingStack: 2000, blindLevels: [[10, 20]], handsPerLevel: null },
        `${seed}/${n}/${block}`, n, { firstButton: block % n })).state;
      const master = createMultiMaster(`${seed}/hero/${n}/${block}/${hero}`, { version: version as 'v1' | 'v2', responseModel: responseModel as 'rank' | 'potential', rolloutSamples, rolloutWeight,
        actionSet, policyMode, blendWeight, evGuard: evGuard === 'on', ...(mode === 'search' ? { policy: null } : {}) });
      const bots = Array.from({ length: n }, (_, s) => opponent === 'previous'
        ? createMultiMaster(`${seed}/opponent/${n}/${block}/${s}`, { version: 'v1', policy: null })
        : createMultiAI(opponent === 'mixed' ? (['easy', 'normal', 'hard'] as const)[s % 3]! : opponent === 'calling' ? 'easy' : opponent as CalcDifficulty,
          `${seed}/opponent/${n}/${block}/${s}`));
      let moves = 0;
      while (!m.hand!.result) {
        if (++moves > 1000) throw new Error('핸드가 종료되지 않았습니다');
        const s = m.hand!.toAct!;
        const v = toMultiView(m, s);
        let action: Action;
        if (s === hero) {
          const t = performance.now();
          action = master.decide(v);
          decisionMs.push(performance.now() - t);
        } else action = opponent === 'calling' ? { type: v.legal!.canCheck ? 'check' : 'call' } : bots[s]!.decide(v);
        m = applyMultiAction(m, s, action).state;
      }
      sum += m.hand!.result!.deltas[hero]! / 20;
      decisions += master.stats.decisions;
      learned += master.stats.learned;
      policyMisses += master.stats.policyMisses; suppressedActions += master.stats.suppressedActions; policyShift += master.stats.policyShift;
    }
    values.push(sum / n);
    if (performance.now() - lastLog > 10_000) {
      console.log(JSON.stringify({ n, blocks: block + 1, bb100: 100 * values.reduce((a, b) => a + b, 0) / values.length }));
      lastLog = performance.now();
    }
  }
  const mean = values.reduce((a, b) => a + b, 0) / blocks;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (blocks - 1);
  const half = 1.96 * Math.sqrt(variance / blocks);
  decisionMs.sort((a, b) => a - b);
  const row = { players: n, hands: blocks * n, bb100: mean * 100, ci95: [(mean - half) * 100, (mean + half) * 100],
    decisions, learned, policyMisses, suppressedActions, meanPolicyShift: policyMode === 'policy' ? null : policyShift / Math.max(1, learned),
    learnedRate: learned / Math.max(1, decisions), meanDecisionMs: decisionMs.reduce((a, b) => a + b, 0) / Math.max(1, decisionMs.length),
    p95DecisionMs: decisionMs[Math.floor(decisionMs.length * 0.95)] ?? 0, seconds: (performance.now() - started) / 1000,
    blockBB: values };
  rows.push(row);
  console.log(JSON.stringify({ ...row, blockBB: undefined }));
  writeFileSync(output, JSON.stringify(report, null, 2));
}
console.log(`Saved ${output}`);
