import { describe, expect, it } from 'vitest';
import { createMultiAI } from '../../src/engine/ai/multi';
import { createMultiMaster, evaluateMultiChoices, multiShowdownValue } from '../../src/engine/ai/multiMaster';
import { multiChoices, multiInfoKey, parseMultiPolicy } from '../../src/engine/ai/multiPolicy';
import { equityVsRanges } from '../../src/engine/ai/range';
import { parseCards } from '../../src/engine/cards';
import { applyMultiAction, createMultiMatch, multiTotalChips, startMultiHand, toMultiView } from '../../src/engine/multi';
import { createRng } from '../../src/engine/rng';
import { rotateView } from '../../src/online/remap';
import { MultiTrainer } from '../../scripts/multi/trainer';

const config = { startingStack: 1000, blindLevels: [[10, 20]] as [number, number][], handsPerLevel: null };

describe('10-max master', () => {
  it('correctly values main/side pots, folded dead money and uncalled excess', () => {
    const amounts = [100, 300, 500];
    expect(multiShowdownValue(amounts, [false, false, false], [true, true, true], [30, 20, 10], 0, 100)).toBe(200);
    expect(multiShowdownValue(amounts, [false, false, false], [true, true, true], [30, 20, 10], 1, 300)).toBe(100);
    expect(multiShowdownValue(amounts, [false, false, false], [true, true, true], [30, 20, 10], 2, 500)).toBe(-300);
    expect(multiShowdownValue([100, 100, 100], [false, true, false], [true, true, true], [20, 99, 20], 0, 100)).toBe(50);
    expect(multiShowdownValue([500, 100, 100], [false, true, true], [true, true, true], [1, 99, 99], 0, 500)).toBe(200);
  });

  it('six-way board ties receive one sixth, not one half', () => {
    const equity = equityVsRanges(parseCards('2c 3d'), parseCards('As Ks Qs Js Ts'), [1, 1, 1, 1, 1], 200, createRng('tie'));
    expect(equity).toBeCloseTo(1 / 6, 10);
    expect(equityVsRanges(parseCards('2c 3d'), parseCards('As Ks Qs Js Ts'), Array(9).fill(1), 100, createRng('ten-tie'))).toBeCloseTo(0.1, 10);
  });

  it('finishes 2–10-player hands with unequal stacks, legal moves and conserved chips', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) for (let hand = 0; hand < 8; hand++) {
      const stacks = Array.from({ length: n }, (_, s) => 40 + s * 150);
      let m = startMultiHand(createMultiMatch(config, `master/${n}/${hand}`, n, { stacks })).state;
      const bots = stacks.map((_, s) => createMultiMaster(`bot/${s}`, { samples: 32, policy: null }));
      let moves = 0;
      while (!m.hand!.result) {
        expect(++moves).toBeLessThan(200);
        const s = m.hand!.toAct!;
        const before = JSON.stringify(m);
        const action = bots[s]!.decide(toMultiView(m, s));
        expect(JSON.stringify(m)).toBe(before);
        m = applyMultiAction(m, s, action).state;
        expect(multiTotalChips(m)).toBe(stacks.reduce((a, b) => a + b, 0));
      }
    }
  });

  it('does not read hidden cards/deck and is deterministic from the player view', () => {
    const m = startMultiHand(createMultiMatch(config, 'hidden', 6)).state;
    const s = m.hand!.toAct!;
    const v = toMultiView(m, s);
    const changed = structuredClone(m);
    changed.hand!.deck.reverse();
    for (let i = 0; i < 6; i++) if (i !== s) changed.hand!.hole[i] = [0, 1];
    const other = toMultiView(changed, s);
    expect(other).toEqual(v);
    expect(createMultiMaster('same').decide(v)).toEqual(createMultiMaster('same').decide(other));
    expect(Object.keys(v)).not.toContain('deck');
  });

  it('plays an elimination tournament through the final heads-up', () => {
    let m = createMultiMatch({ startingStack: 200, blindLevels: [[10, 20], [25, 50], [50, 100], [100, 200], [500, 1000]], handsPerLevel: 2 }, 'tournament-master', 10);
    const bots = Array.from({ length: 10 }, (_, s) => createMultiMaster(`tournament/${s}`, { samples: 32, policy: null }));
    for (let hand = 0; hand < 50 && m.winner === null; hand++) {
      m = startMultiHand(m).state;
      while (!m.hand!.result) {
        const s = m.hand!.toAct!;
        m = applyMultiAction(m, s, bots[s]!.decide(toMultiView(m, s))).state;
        expect(multiTotalChips(m)).toBe(2000);
      }
    }
    expect(m.winner).not.toBeNull();
    expect(m.stacks[m.winner!]).toBe(2000);
  });

  it('keeps legal all-in re-raises after an open and three-bet', () => {
    let m = startMultiHand(createMultiMatch(config, 'reraise', 6)).state;
    m = applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 60 }).state;
    m = applyMultiAction(m, m.hand!.toAct!, { type: 'raise', to: 200 }).state;
    const v = toMultiView(m, m.hand!.toAct!);
    expect(multiChoices(v).some((x) => x.action.type === 'allin')).toBe(true);
    for (const choice of multiChoices(v)) expect(() => applyMultiAction(m, v.seat, choice.action)).not.toThrow();
  });

  it('preserves public pot contributions and policy keys under seat rotation', () => {
    const m = startMultiHand(createMultiMatch(config, 'rotate', 6)).state;
    const v = toMultiView(m, m.hand!.toAct!);
    const rotated = rotateView(v, v.seat);
    expect(rotated.contributed[0]).toBe(v.contributed[v.seat]);
    expect(multiInfoKey(rotated)).toBe(multiInfoKey(v));
  });

  it('cannot bluff an all-in player off the pot or win an ineligible side pot', () => {
    const m = startMultiHand(createMultiMatch(config, 'allin', 3)).state;
    const v = toMultiView(m, m.hand!.toAct!);
    const hero = v.seat;
    // Everyone shares the board's royal flush; opponents are all in.
    v.hole = parseCards('2c 3d'); v.board = parseCards('As Ks Qs Js Ts'); v.street = 'river';
    v.stacks = [0, 0, 0]; v.stacks[hero] = 100;
    v.bets = [100, 100, 100]; v.bets[hero] = 0;
    v.contributed = v.bets.slice(); v.pot = 0;
    v.legal = { ...v.legal!, canRaise: false, canCheck: false, canCall: true, canFold: true, callAmount: 100, minRaiseTo: null, maxRaiseTo: null };
    const ev = evaluateMultiChoices(v, createRng('board'), 100);
    expect(ev).toEqual([0, 0]);
  });

  it('validates policy files and uses a compatible learned entry', () => {
    const m = startMultiHand(createMultiMatch(config, 'learned', 4)).state;
    const v = toMultiView(m, m.hand!.toAct!);
    const choices = multiChoices(v), key = multiInfoKey(v, choices, 1);
    const file = { version: 1, algorithm: 'external-sampling-mccfr-abstract', iterations: 100, seed: 'test', players: [2, 3, 4, 5, 6],
      entries: { [key]: { visits: 100, probs: choices.map(() => 1 / choices.length) } } };
    const policy = parseMultiPolicy(file);
    const ai = createMultiMaster('learned', { samples: 32, policy });
    applyMultiAction(m, v.seat, ai.decide(v));
    expect(ai.stats.learned).toBe(1);
    expect(() => parseMultiPolicy({ ...file, version: 99 })).toThrow();
    expect(() => parseMultiPolicy({ ...file, entries: { [key]: { visits: 1, probs: [NaN] } } })).toThrow();
  });

  it('resumes training reproducibly and collects all 2–10 player situations', () => {
    const a = new MultiTrainer('resume');
    for (let i = 0; i < 100; i++) a.step();
    const b = MultiTrainer.restore(a.checkpoint());
    for (let i = 0; i < 10; i++) { a.step(); b.step(); }
    expect(b.checkpoint()).toEqual(a.checkpoint());
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) expect([...a.nodes.keys()].some((key) => key.startsWith(`v2:${n}:`))).toBe(true);
  });

  it('loads and uses v2 ten-player entries without confusing legacy keys', () => {
    const m = startMultiHand(createMultiMatch(config, 'ten-policy', 10)).state;
    const v = toMultiView(m, m.hand!.toAct!), choices = multiChoices(v);
    const file = { version: 2, algorithm: 'external-sampling-mccfr-abstract', iterations: 100, seed: 'test',
      players: [2, 3, 4, 5, 6, 7, 8, 9, 10], entries: { [multiInfoKey(v)]: { visits: 50, probs: choices.map(() => 1 / choices.length) } } };
    const ai = createMultiMaster('new-model', { samples: 32, policy: parseMultiPolicy(file) });
    applyMultiAction(m, v.seat, ai.decide(v));
    expect(ai.stats.learned).toBe(1);
    expect(() => parseMultiPolicy({ ...file, version: 1, players: [2, 3, 4, 5, 6] })).toThrow();
    expect(() => parseMultiPolicy({ ...file, players: [10, 10] })).toThrow();
    expect(() => parseMultiPolicy({ ...file, players: [11] })).toThrow();
  });

  it('bounds memory, preserves deterministic resume after eviction and exports valid ten-player policies', () => {
    const a = new MultiTrainer('bounded', { maxNodes: 1000 });
    for (let i = 0; i < 500; i++) a.step();
    expect(a.nodes.size).toBeLessThanOrEqual(1000);
    expect(a.evicted).toBeGreaterThan(0);
    const b = MultiTrainer.restore(JSON.parse(JSON.stringify(a.checkpoint())));
    for (let i = 0; i < 30; i++) { a.step(); b.step(); }
    expect(a.checkpoint()).toEqual(b.checkpoint());
    const file = a.export();
    expect(file.players).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    if (Object.keys(file.entries).length) expect(parseMultiPolicy(file).version).toBe(2);
    expect(() => MultiTrainer.restore({ ...a.checkpoint(), version: 1 } as never)).toThrow();
  });

  it('distinguishes effective stacks, pending actions, multi-calls and suitedness without seat bias', () => {
    const m = startMultiHand(createMultiMatch(config, 'new-key', 10)).state;
    const v = toMultiView(m, m.hand!.toAct!);
    expect(multiInfoKey(v)).toBe(multiInfoKey(rotateView(v, v.seat)));
    const short = structuredClone(v);
    short.stacks = short.stacks.map((s, i) => i === v.seat ? s : 100);
    expect(multiInfoKey(short)).not.toBe(multiInfoKey(v));
    const acted = { ...v, acted: v.acted.map(() => true) };
    expect(multiInfoKey(acted)).not.toBe(multiInfoKey(v));
    const suited = { ...v, hole: parseCards('As Ks') };
    const off = { ...v, hole: parseCards('As Kd') };
    expect(multiInfoKey(suited)).not.toBe(multiInfoKey(off));
  });

  it('factory routes master to the new AI and supports ten-player tables', () => {
    const ai = createMultiAI('master', 'factory');
    expect('stats' in ai).toBe(true);
    expect('version' in ai && ai.version).toBe('v2');
    const m = startMultiHand(createMultiMatch(config, 'ten', 10)).state;
    expect(() => applyMultiAction(m, m.hand!.toAct!, ai.decide(toMultiView(m, m.hand!.toAct!)))).not.toThrow();
  });
});
