import { describe, expect, it } from 'vitest';
import { MultiTrainer, type Checkpoint } from '../../scripts/multi/trainer';
import { createMultiMaster } from '../../src/engine/ai/multiMaster';
import { multiChoices, multiInfoKey, parseMultiPolicy } from '../../src/engine/ai/multiPolicy';
import { applyMultiAction, createMultiMatch, multiTotalChips, startMultiHand, toMultiView } from '../../src/engine/multi';

const config = { startingStack: 20_000, blindLevels: [[10, 20]] as [number, number][], handsPerLevel: null };
describe('controlled master experiments', () => {
  it('preserves regret-trained states even when the separate averaging path has not visited them', () => {
    const checkpoint: Checkpoint = { version: 2, seed: 'retention', iterations: 100, evicted: 0,
      options: { players: [2], maxNodes: 100, linear: true },
      nodes: Array.from({ length: 100 }, (_, i) => [`v2:2:fixture-${i}:fc`,
        { regrets: [0, 100], sum: [0, 0], visits: 0, updates: i === 0 ? 1000 : 0, lastTouched: 0 }]) };
    const old = MultiTrainer.restore(checkpoint);
    const improved = MultiTrainer.restore({ ...checkpoint, options: { ...checkpoint.options, retention: 'updates' } });
    old.step(); improved.step();
    expect(old.nodes.has('v2:2:fixture-0:fc')).toBe(false);
    expect(improved.nodes.has('v2:2:fixture-0:fc')).toBe(true);
    expect(improved.nodes.size).toBeLessThanOrEqual(100);
    expect(old.diagnostics().evictedUpdates).toBeGreaterThanOrEqual(1000);
  });

  it('resumes expanded training deterministically after memory pressure', () => {
    const a = new MultiTrainer('expanded-resume', { maxNodes: 1000, retention: 'updates', actionSet: 'expanded', players: [2, 6, 10] });
    for (let i = 0; i < 60; i++) a.step();
    const b = MultiTrainer.restore(JSON.parse(JSON.stringify(a.checkpoint())));
    for (let i = 0; i < 10; i++) { a.step(); b.step(); }
    expect(b.checkpoint()).toEqual(a.checkpoint());
    expect(a.diagnostics().retainedUpdates).toBeGreaterThan(0);
    const policy = a.export();
    if (Object.keys(policy.entries).length) expect(parseMultiPolicy(policy).actionSet).toBe('expanded');
  });

  it('imports older checkpoints without inventing historical update counts', () => {
    const a = new MultiTrainer('old');
    for (let i = 0; i < 20; i++) a.step();
    const old = a.checkpoint(); delete old.metrics; delete old.options.retention; delete old.options.actionSet;
    for (const [, node] of old.nodes) { delete node.updates; delete node.lastTouched; }
    const restored = MultiTrainer.restore(old);
    expect(restored.options.retention).toBe('visits');
    expect(restored.options.actionSet).toBe('legacy');
    expect(restored.diagnostics().retainedUpdates).toBe(0);
    expect(() => restored.step()).not.toThrow();
  });

  it('offers a legal non-all-in four-bet when deep stacks made legacy choices fold/call only', () => {
    let m = startMultiHand(createMultiMatch(config, 'fourbet', 6)).state;
    m = applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 60 }).state;
    m = applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 180 }).state;
    const view = toMultiView(m, m.hand!.toAct!);
    expect(multiChoices(view).some((c) => c.action.type === 'raise')).toBe(false);
    expect(multiChoices(view, 'expanded').some((c) => c.action.type === 'raise')).toBe(true);
    for (const choice of multiChoices(view, 'expanded')) expect(() => applyMultiAction(m, view.seat, choice.action)).not.toThrow();
  });

  it('uses covered policy probabilities directly and records calculation fallback for missing states', () => {
    const m = startMultiHand(createMultiMatch(config, 'policy-direct', 6)).state;
    const v = toMultiView(m, m.hand!.toAct!), choices = multiChoices(v);
    expect(choices[0]!.action.type).toBe('fold');
    const policy = parseMultiPolicy({ version: 2, algorithm: 'external-sampling-mccfr-abstract', iterations: 100, seed: 'unit',
      players: [6], entries: { [multiInfoKey(v)]: { visits: 100, probs: choices.map((_, i) => i === 0 ? 1 : 0) } } });
    const direct = createMultiMaster('direct', { policy, policyMode: 'policy' });
    expect(direct.decide(v)).toEqual({ type: 'fold' }); expect(direct.stats.searched).toBe(0);
    const absent = createMultiMaster('absent', { policy: { ...policy, entries: new Map() }, policyMode: 'policy', samples: 16 });
    expect(() => applyMultiAction(m, v.seat, absent.decide(v))).not.toThrow();
    expect(absent.stats.policyMisses).toBe(1); expect(absent.stats.searched).toBe(1);
    const blendZero = createMultiMaster('zero', { policy, policyMode: 'blend', blendWeight: 0, samples: 16 });
    expect(blendZero.decide(v)).toEqual(createMultiMaster('zero', { policy: null, samples: 16 }).decide(v));
    expect(() => createMultiMaster('wrong', { policy, actionSet: 'expanded' }).decide(v)).toThrow(/베팅 후보/);
  });

  it('finishes expanded 2/6/10-player hands with legal actions and conserved chips', () => {
    for (const n of [2, 6, 10]) {
      let m = startMultiHand(createMultiMatch({ ...config, startingStack: 1000 }, `expanded-${n}`, n)).state;
      const bots = Array.from({ length: n }, (_, s) => createMultiMaster(`s${s}`, { policy: null, actionSet: 'expanded', samples: 16 }));
      let actions = 0;
      while (!m.hand!.result) {
        expect(++actions).toBeLessThan(300);
        const seat = m.hand!.toAct!;
        m = applyMultiAction(m, seat, bots[seat]!.decide(toMultiView(m, seat))).state;
        expect(multiTotalChips(m)).toBe(n * 1000);
      }
    }
  });
});
