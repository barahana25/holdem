import type { AIPlayer } from './ai';
import { applyAction, createMatch, DEFAULT_CONFIG, type MatchConfig, type Seat, startHand, toPlayerView } from './game';

// UI 없이 AI끼리 매치를 진행한다 (헤드리스 대전, 확장 기능 대비)

export interface MatchOutcome {
  /** 좌석 0의 승리 여부. 핸드 제한에 걸리면 칩이 많은 쪽 */
  winner: Seat;
  hands: number;
  finalStacks: [number, number];
  /** 핸드 제한으로 끝났는가 */
  capped: boolean;
}

export function playMatch(players: [AIPlayer, AIPlayer], seed: string, opts: { config?: MatchConfig; maxHands?: number } = {}): MatchOutcome {
  const maxHands = opts.maxHands ?? 500;
  let m = createMatch(opts.config ?? DEFAULT_CONFIG, seed);
  while (m.winner === null && m.handNo < maxHands) {
    m = startHand(m).state;
    while (!m.hand!.result) {
      const seat = m.hand!.toAct!;
      const { action } = players[seat].decide(toPlayerView(m, seat));
      m = applyAction(m, seat, action).state;
    }
    players[0].observe(m.hand!.log, 0);
    players[1].observe(m.hand!.log, 1);
  }
  const capped = m.winner === null;
  const winner: Seat = m.winner ?? (m.stacks[0] >= m.stacks[1] ? 0 : 1);
  return { winner, hands: m.handNo, finalStacks: [m.stacks[0], m.stacks[1]], capped };
}
