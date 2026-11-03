import { createAI } from '../../src/engine/ai';
import { applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, type MatchState, startHand, toPlayerView } from '../../src/engine/game';
import { buildHandRecord, type HandRecord, type MatchRecord, SCHEMA_VERSION } from '../../src/engine/records';

/** AI끼리 n핸드를 진행하며 기록을 만든다 */
export function playRecorded(seed: string, maxHands: number, t0 = new Date(2026, 10, 2, 21, 0).getTime()): { hands: HandRecord[]; match: MatchRecord } {
  const ais = [createAI('normal', `${seed}/0`), createAI('hard', `${seed}/1`)];
  let m: MatchState = createMatch(DEFAULT_CONFIG, seed);
  const hands: HandRecord[] = [];
  while (m.winner === null && m.handNo < maxHands) {
    const events: GameEvent[] = [];
    const r = startHand(m);
    m = r.state;
    events.push(...r.events);
    while (!m.hand!.result) {
      const s = m.hand!.toAct!;
      const step = applyAction(m, s, ais[s]!.decide(toPlayerView(m, s)).action);
      m = step.state;
      events.push(...step.events);
    }
    const at = t0 + m.handNo * 60_000;
    hands.push(buildHandRecord({ id: `${seed}-${m.handNo}`, matchId: seed, hand: m.hand!, events, startedAt: at, endedAt: at + 30_000, equity: [], aiDecisions: [] }));
  }
  const match: MatchRecord = {
    id: seed, schemaVersion: SCHEMA_VERSION, startedAt: t0, endedAt: t0 + m.handNo * 60_000, seed, difficulty: 'hard', config: DEFAULT_CONFIG,
    result: m.winner === null ? 'in-progress' : m.winner === 0 ? 'win' : 'loss', handsPlayed: m.handNo, finalStacks: [...m.stacks],
  };
  return { hands, match };
}
