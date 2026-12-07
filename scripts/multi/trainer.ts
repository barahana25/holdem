import { applyMultiAction, createMultiMatch, startMultiHand, toMultiView, type MMatchState } from '../../src/engine/multi';
import { createRng, type Rng } from '../../src/engine/rng';
import { MULTI_PLAYERS, multiChoices, multiInfoKey, type MultiActionSet, type MultiPolicyFile } from '../../src/engine/ai/multiPolicy';
import { sampleIndex } from '../../src/engine/ai/math';

export interface TrainNode { regrets: number[]; sum: number[]; visits: number; updates?: number; lastTouched?: number }
export interface TrainerOptions { players: number[]; maxNodes: number; linear: boolean; retention?: 'visits' | 'updates'; actionSet?: MultiActionSet }
export interface Checkpoint { version: 2; seed: string; iterations: number; evicted: number; options: TrainerOptions; nodes: [string, TrainNode][];
  metrics?: { created: number; evictedUpdates: number; evictedVisits: number } }

/** External-sampling MCCFR on the real multi-player rules with a reduced information/action space.
 * Multiplayer + imperfect recall: empirical training, NOT a Nash-equilibrium guarantee.
 */
export class MultiTrainer {
  readonly nodes = new Map<string, TrainNode>();
  iterations = 0;
  traversed = 0;
  evicted = 0;
  created = 0;
  evictedUpdates = 0;
  evictedVisits = 0;
  readonly options: TrainerOptions;
  constructor(readonly seed: string, options: Partial<TrainerOptions> = {}) {
    this.options = { players: MULTI_PLAYERS.slice(), maxNodes: 750_000, linear: true, retention: 'visits', actionSet: 'legacy', ...options };
    const { players, maxNodes } = this.options;
    if (!players.length || new Set(players).size !== players.length || players.some((n) => !MULTI_PLAYERS.includes(n)) ||
      !Number.isSafeInteger(maxNodes) || maxNodes < 100 || typeof this.options.linear !== 'boolean' ||
      !['visits', 'updates'].includes(this.options.retention!) || !['legacy', 'expanded'].includes(this.options.actionSet!)) throw new Error('학습 설정 오류');
    this.options.players = players.slice();
  }

  /** Keep recurrent information sets within a bounded memory budget. This eviction
   * is an engineering approximation, not theoretical regret-based pruning. */
  private trim(): void {
    if (this.nodes.size <= this.options.maxNodes) return;
    let remove = this.nodes.size - Math.floor(this.options.maxNodes * 0.9);
    if (this.options.retention === 'updates') {
      // Count actual regret updates independently from the separate averaging path.
      // Break equal-support ties by recency, with stable insertion order as final tie.
      const ranked = [...this.nodes].sort(([, a], [, b]) =>
        (a.visits + (a.updates ?? 0)) - (b.visits + (b.updates ?? 0)) || (a.lastTouched ?? 0) - (b.lastTouched ?? 0));
      for (let i = 0; i < remove; i++) this.evict(ranked[i]![0], ranked[i]![1]);
      return;
    }
    const visits = [...this.nodes.values()].map((n) => n.visits).sort((a, b) => a - b);
    const threshold = visits[remove - 1]!;
    for (const [key, node] of this.nodes) if (node.visits <= threshold && remove > 0) {
      this.evict(key, node); remove--;
    }
  }

  private evict(key: string, node: TrainNode): void {
    this.nodes.delete(key); this.evicted++;
    this.evictedUpdates += node.updates ?? 0; this.evictedVisits += node.visits;
  }

  diagnostics() {
    let retainedUpdates = 0, retainedVisits = 0;
    const perPlayers: Record<string, number> = {};
    for (const [key, node] of this.nodes) {
      retainedUpdates += node.updates ?? 0; retainedVisits += node.visits;
      const n = key.split(':')[1]!; perPlayers[n] = (perPlayers[n] ?? 0) + 1;
    }
    return { created: this.created, evictedUpdates: this.evictedUpdates, evictedVisits: this.evictedVisits,
      retainedUpdates, retainedVisits, perPlayers };
  }

  private policy(key: string, count: number) {
    let node = this.nodes.get(key);
    if (!node) {
      node = { regrets: Array(count).fill(0), sum: Array(count).fill(0), visits: 0, updates: 0, lastTouched: this.iterations };
      this.nodes.set(key, node);
      this.created++;
    }
    const total = node.regrets.reduce((a, b) => a + Math.max(0, b), 0);
    const probs = node.regrets.map((x) => total > 0 ? Math.max(0, x) / total : 1 / count);
    return { node, probs };
  }

  private traverse(m: MMatchState, player: number, rng: Rng): number {
    this.traversed++;
    const h = m.hand!;
    if (h.result) return h.result.deltas[player]! / h.bb;
    const seat = h.toAct!;
    const view = toMultiView(m, seat);
    const actions = multiChoices(view, this.options.actionSet);
    const { node, probs } = this.policy(multiInfoKey(view, actions), actions.length);
    if (seat !== player) {
      const i = sampleIndex(probs, rng);
      return this.traverse(applyMultiAction(m, seat, actions[i]!.action).state, player, rng);
    }
    const values = actions.map((a) => this.traverse(applyMultiAction(m, seat, a.action).state, player, rng));
    const expected = values.reduce((sum, x, i) => sum + x * probs[i]!, 0);
    const weight = this.options.linear ? this.iterations + 1 : 1;
    node.updates = (node.updates ?? 0) + 1; node.lastTouched = this.iterations;
    for (let i = 0; i < actions.length; i++) node.regrets[i]! += weight * (values[i]! - expected);
    return expected;
  }

  /** Independent trajectory to estimate reach-weighted mean policies.
   * Weight = own reach / sampled reach; floor bounds variance in extremely rare states.
   */
  private average(m: MMatchState, rng: Rng): void {
    const reach = Array(m.n).fill(1) as number[];
    let sampledReach = 1;
    while (!m.hand!.result) {
      const seat = m.hand!.toAct!;
      const v = toMultiView(m, seat);
      const actions = multiChoices(v, this.options.actionSet);
      const { node, probs } = this.policy(multiInfoKey(v, actions), actions.length);
      const weight = Math.min(1e6, reach[seat]! / Math.max(1e-15, sampledReach)) * (this.options.linear ? this.iterations + 1 : 1);
      node.visits++;
      node.lastTouched = this.iterations;
      for (let i = 0; i < probs.length; i++) node.sum[i]! += weight * probs[i]!;
      const pick = sampleIndex(probs, rng);
      reach[seat]! *= probs[pick]!;
      sampledReach *= probs[pick]!;
      m = applyMultiAction(m, seat, actions[pick]!.action).state;
    }
  }

  step(): void {
    const i = this.iterations;
    const n = this.options.players[i % this.options.players.length]!;
    const rng = createRng(`${this.seed}/${i}`);
    const bb = 20;
    const base = [10, 25, 60, 100][rng.int(4)]!;
    const stacks = Array.from({ length: n }, () => bb * Math.max(3, Math.round(base * [0.5, 1, 1, 2][rng.int(4)]!)));
    const m = startMultiHand(createMultiMatch({ startingStack: base * bb, blindLevels: [[bb / 2, bb]], handsPerLevel: null },
      `${this.seed}/deal/${i}`, n, { stacks, firstButton: rng.int(n) })).state;
    // Rotate the updating seat independently of player count.
    this.traverse(m, Math.floor(i / this.options.players.length) % n, rng);
    this.average(m, rng);
    this.iterations++;
    this.trim();
  }

  export(): MultiPolicyFile {
    const entries: MultiPolicyFile['entries'] = {};
    for (const [key, node] of this.nodes) {
      const total = node.sum.reduce((a, b) => a + b, 0);
      if (node.visits < 8 || total <= 0) continue;
      entries[key] = { visits: node.visits, probs: node.sum.map((x) => x / total) };
    }
    return { version: 2, algorithm: 'external-sampling-mccfr-abstract', iterations: this.iterations,
      seed: this.seed, players: this.options.players.slice(), actionSet: this.options.actionSet, entries };
  }

  checkpoint(): Checkpoint { return { version: 2, seed: this.seed, iterations: this.iterations, evicted: this.evicted, options: this.options, nodes: [...this.nodes],
    metrics: { created: this.created, evictedUpdates: this.evictedUpdates, evictedVisits: this.evictedVisits } }; }
  static restore(c: Checkpoint): MultiTrainer {
    if (c.version !== 2 || !Number.isSafeInteger(c.iterations) || c.iterations < 0 || typeof c.seed !== 'string' || !Array.isArray(c.nodes) ||
      !c.options || !Number.isSafeInteger(c.evicted) || c.evicted < 0) throw new Error('잘못된 학습 체크포인트 (v2 필요)');
    const trainer = new MultiTrainer(c.seed, c.options);
    trainer.iterations = c.iterations;
    trainer.evicted = c.evicted;
    if (c.metrics) {
      if (Object.values(c.metrics).some((x) => !Number.isSafeInteger(x) || x < 0)) throw new Error('잘못된 진단 정보');
      trainer.created = c.metrics.created; trainer.evictedUpdates = c.metrics.evictedUpdates; trainer.evictedVisits = c.metrics.evictedVisits;
    }
    for (const [key, node] of c.nodes) {
      if (!key.startsWith('v2:') || !node.regrets.length || node.regrets.length !== key.split(':').at(-1)!.length || node.regrets.length !== node.sum.length ||
        [...node.regrets, ...node.sum].some((x) => !Number.isFinite(x)) || node.sum.some((x) => x < 0) ||
        !Number.isSafeInteger(node.visits) || node.visits < 0 ||
        !Number.isSafeInteger(node.updates ?? 0) || (node.updates ?? 0) < 0 ||
        !Number.isSafeInteger(node.lastTouched ?? 0) || (node.lastTouched ?? 0) < 0 || (node.lastTouched ?? 0) > c.iterations) throw new Error('잘못된 학습 노드');
      trainer.nodes.set(key, { regrets: node.regrets.slice(), sum: node.sum.slice(), visits: node.visits, updates: node.updates ?? 0, lastTouched: node.lastTouched ?? 0 });
    }
    if (trainer.nodes.size > trainer.options.maxNodes) throw new Error('체크포인트 노드 예산 초과');
    return trainer;
  }
}
