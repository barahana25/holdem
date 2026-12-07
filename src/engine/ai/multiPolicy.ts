import { rankOf, suitOf } from '../cards';
import { evaluateFast } from '../evaluator';
import type { Action, MView } from '../multi';
import { handPercentile } from './range';

/** Shared by training and inference. A deliberately small, imperfect-recall abstraction. */
export const MULTI_POLICY_VERSION = 2;
export const MULTI_PLAYERS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
export interface MultiChoice { code: string; action: Action }
export type MultiActionSet = 'legacy' | 'expanded';

export function multiChoices(v: MView, actionSet: MultiActionSet = 'legacy'): MultiChoice[] {
  const l = v.legal;
  if (!l || v.toAct !== v.seat) throw new Error('AI의 차례가 아닙니다');
  const out: MultiChoice[] = [];
  if (l.canFold) out.push({ code: 'f', action: { type: 'fold' } });
  out.push({ code: 'c', action: { type: l.canCheck ? 'check' : 'call' } });
  const raises = v.log.filter((a) => a.street === v.street && (a.kind === 'raise' || a.kind === 'bet')).length;
  if (!l.canRaise) return out;
  const pot = v.pot + v.bets.reduce((a, b) => a + b, 0);
  const bet = Math.max(...v.bets);
  const limpers = v.log.filter((a) => a.street === 'preflop' && a.kind === 'call').length;
  const open = v.street === 'preflop' && bet === v.bb;
  const targets: [string, number][] = actionSet === 'legacy'
    ? raises >= 2 ? [] : open
      ? [['h', (2.5 + limpers) * v.bb], ['p', (4 + limpers) * v.bb]]
      : [['h', bet + 0.5 * (pot + l.callAmount)], ['p', bet + pot + l.callAmount]]
    : open ? [['h', (2.5 + limpers) * v.bb], ['p', (4 + limpers) * v.bb]]
      // Keep non-all-in re-raises available. Limit late raising branches without
      // removing the legal raise entirely; small/overbet sizes are street-aware.
      : raises >= 3 ? [['p', bet + pot + l.callAmount]]
        : v.street === 'preflop' ? [['h', bet + 0.5 * (pot + l.callAmount)], ['p', bet + pot + l.callAmount]]
          : [['t', bet + (pot + l.callAmount) / 3], ['h', bet + 0.5 * (pot + l.callAmount)],
            ['p', bet + pot + l.callAmount], ['o', bet + 1.5 * (pot + l.callAmount)]];
  // Deep-stack open shoves are outside this abstraction. Short-stack jams and
  // all-in re-raises remain available, including after two ordinary raises.
  if (v.stacks[v.seat]! <= 4 * (pot + l.callAmount)) targets.push(['a', l.maxRaiseTo!]);
  const seen = new Set<number>();
  for (const [code, raw] of targets) {
    const to = Math.max(l.minRaiseTo!, Math.min(l.maxRaiseTo!, Math.round(raw)));
    if (seen.has(to)) continue;
    seen.add(to);
    out.push({ code: to === l.maxRaiseTo ? 'a' : code, action: to === l.maxRaiseTo ? { type: 'allin' } : { type: 'raise', to } });
  }
  return out;
}

function cardClass(v: MView): string {
  const [a, b] = v.hole as [number, number];
  if (!v.board.length) return `p${Math.min(9, Math.floor(handPercentile(a, b) * 10))}`;
  const cards = [...v.hole, ...v.board];
  const score = evaluateFast(cards);
  const category = score >>> 20;
  const high = (score >>> 16) & 15;
  const suits = [0, 0, 0, 0];
  const ranks = new Set<number>();
  for (const c of cards) { suits[suitOf(c)]!++; ranks.add(rankOf(c)); }
  if (ranks.has(12)) ranks.add(-1);
  let connected = 0;
  for (let low = -1; low <= 8; low++) {
    let n = 0;
    for (let r = low; r < low + 5; r++) if (ranks.has(r)) n++;
    connected = Math.max(connected, n);
  }
  const draw = v.board.length < 5 && (Math.max(...suits) === 4 || connected === 4) ? 1 : 0;
  // Distinguish board-only pairs from pairs held by the player.
  const pairedHole = v.board.some((c) => rankOf(c) === rankOf(a) || rankOf(c) === rankOf(b)) || rankOf(a) === rankOf(b);
  return `${category}${Math.floor(high / 4)}${draw}${pairedHole ? 1 : 0}`;
}

export function multiInfoKey(v: MView, choices = multiChoices(v), version: 1 | 2 = 2): string {
  const seats = v.inHand.map((_, s) => s).filter((s) => v.inHand[s]);
  const live = seats.filter((s) => !v.folded[s]);
  const order = seats.slice().sort((a, b) => ((a - v.button + v.n) % v.n) - ((b - v.button + v.n) % v.n));
  const pos = order.indexOf(v.seat);
  const pot = v.pot + v.bets.reduce((a, b) => a + b, 0);
  const odds = v.legal!.callAmount / Math.max(1, pot + v.legal!.callAmount);
  const spr = v.stacks[v.seat]! / Math.max(pot, v.bb);
  const stack = v.stacks[v.seat]! / v.bb;
  const sprBin = spr < 1 ? 0 : spr < 3 ? 1 : spr < 8 ? 2 : 3;
  const stackBin = stack <= 15 ? 0 : stack <= 40 ? 1 : stack <= 100 ? 2 : 3;
  const allins = live.filter((s) => v.stacks[s] === 0).length;
  const aggression = Math.min(2, v.log.filter((a) => a.street === v.street && (a.kind === 'raise' || a.kind === 'bet')).length);
  const legacy = [seats.length, live.length, pos, v.board.length, cardClass(v), sprBin, stackBin,
    odds === 0 ? 0 : odds < 0.2 ? 1 : odds < 0.35 ? 2 : 3, allins, aggression,
    choices.map((c) => c.code).join('')];
  if (version === 1) return legacy.join(':');
  const opponents = live.filter((s) => s !== v.seat);
  const effective = Math.min(v.stacks[v.seat]!, Math.max(0, ...opponents.map((s) => v.stacks[s]!))) / v.bb;
  const effectiveBin = effective <= 15 ? 0 : effective <= 40 ? 1 : effective <= 100 ? 2 : 3;
  const pending = Math.min(2, opponents.filter((s) => !v.acted[s] && v.stacks[s]! > 0).length);
  const calls = Math.min(2, v.log.filter((a) => a.street === v.street && a.kind === 'call').length);
  const preRaises = Math.min(3, v.log.filter((a) => a.street === 'preflop' && (a.kind === 'raise' || a.kind === 'bet')).length);
  const [a, b] = v.hole as [number, number];
  const shape = rankOf(a) === rankOf(b) ? 'p' : suitOf(a) === suitOf(b) ? 's' : 'o';
  const boardSuits = [0, 0, 0, 0];
  for (const c of v.board) boardSuits[suitOf(c)]!++;
  const texture = `${Math.max(...boardSuits) >= 3 ? 1 : 0}${new Set(v.board.map(rankOf)).size < v.board.length ? 1 : 0}`;
  // Version prefix prevents accidentally interpreting an old abstraction as this one.
  legacy.splice(-1, 0, `${effectiveBin}${pending}${calls}${preRaises}`, v.board.length ? texture : shape);
  return `v2:${legacy.join(':')}`;
}

export interface MultiPolicyEntry { visits: number; probs: number[] }
export interface MultiPolicyFile {
  version: 1 | 2;
  algorithm: 'external-sampling-mccfr-abstract';
  iterations: number;
  seed: string;
  players: number[];
  /** Absent in older models. Action codes are part of the information key. */
  actionSet?: MultiActionSet;
  entries: Record<string, MultiPolicyEntry>;
}
export interface MultiPolicy extends Omit<MultiPolicyFile, 'entries'> { entries: Map<string, MultiPolicyEntry> }

export function parseMultiPolicy(value: unknown): MultiPolicy {
  const f = value as MultiPolicyFile;
  if (!f || ![1, 2].includes(f.version) || f.algorithm !== 'external-sampling-mccfr-abstract' ||
    !Number.isSafeInteger(f.iterations) || f.iterations < 1 || typeof f.seed !== 'string' ||
    !Array.isArray(f.players) || !f.players.length || new Set(f.players).size !== f.players.length ||
    f.players.some((n) => !Number.isInteger(n) || n < 2 || n > (f.version === 1 ? 6 : 10)) ||
    (f.actionSet !== undefined && !['legacy', 'expanded'].includes(f.actionSet)) ||
    (f.version === 1 && f.actionSet === 'expanded') ||
    !f.entries || typeof f.entries !== 'object' || Array.isArray(f.entries)) throw new Error('다인원 전략표 형식 오류');
  const entries = new Map<string, MultiPolicyEntry>();
  for (const [key, e] of Object.entries(f.entries)) {
    if ((f.version === 2) !== key.startsWith('v2:')) throw new Error('전략표 상태 버전 불일치');
    const count = key.split(':').at(-1)!.length;
    if (!e || !Number.isSafeInteger(e.visits) || e.visits < 1 || !Array.isArray(e.probs) ||
      e.probs.length !== count || count < 1 || count > (f.actionSet === 'expanded' ? 7 : 5) || e.probs.some((p) => !Number.isFinite(p) || p < 0) ||
      Math.abs(e.probs.reduce((a, b) => a + b, 0) - 1) > 0.001) throw new Error('다인원 전략 확률 오류');
    entries.set(key, { visits: e.visits, probs: e.probs.slice() });
  }
  if (!entries.size) throw new Error('다인원 전략표가 비어 있습니다');
  return { ...f, entries };
}

let loaded: MultiPolicy | null = null;
export const setMultiPolicy = (policy: MultiPolicy | null): void => { loaded = policy; };
export const getMultiPolicy = (): MultiPolicy | null => loaded;
