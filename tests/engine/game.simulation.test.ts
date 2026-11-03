import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  DEFAULT_CONFIG,
  getLegalActions,
  type MatchState,
  startHand,
  totalChips,
} from '../../src/engine/game';
import { createRng } from '../../src/engine/rng';
import { randomAction } from './gameHelpers';

// 헤드리스 대량 대전: UI 없이 엔진만으로 매치를 끝까지 진행하며 불변식을 검사한다

function runMatch(seed: string, maxHands = 3000): { m: MatchState; hands: number; actions: number } {
  const rng = createRng(`bot/${seed}`);
  let m = createMatch(DEFAULT_CONFIG, seed);
  const TOTAL = DEFAULT_CONFIG.startingStack * 2;
  let actions = 0;

  while (m.winner === null && m.handNo < maxHands) {
    m = startHand(m).state;
    while (!m.hand!.result) {
      const h = m.hand!;
      const legal = getLegalActions(h);
      m = applyAction(m, h.toAct!, randomAction(legal, rng)).state;
      actions++;
      const hh = m.hand!;
      // 칩 보존과 음수 금지
      expect(totalChips(m)).toBe(TOTAL);
      expect(Math.min(...hh.stacks, ...hh.bets, hh.pot)).toBeGreaterThanOrEqual(0);
    }
    const h = m.hand!;
    expect(m.stacks[0] + m.stacks[1]).toBe(TOTAL);
    expect(h.result!.deltas[0] + h.result!.deltas[1]).toBe(0);
    // 쇼다운이면 보드 5장, 52장 중 쓰인 카드가 중복되지 않는다
    if (h.result!.endedBy === 'showdown') expect(h.board).toHaveLength(5);
    const used = [...h.hole[0], ...h.hole[1], ...h.board, ...h.burned];
    expect(new Set(used).size).toBe(used.length);
  }
  return { m, hands: m.handNo, actions };
}

describe('무작위 봇 대전', () => {
  it('200매치를 모두 끝까지 진행하고 매 행동마다 칩이 보존된다', () => {
    let totalHands = 0;
    for (let i = 0; i < 200; i++) {
      const { m, hands } = runMatch(`sim-${i}`);
      expect(m.winner).not.toBeNull();
      totalHands += hands;
    }
    expect(totalHands).toBeGreaterThan(200);
  }, 120_000);

  it('같은 시드면 매치 전체가 똑같이 재현된다', () => {
    const a = runMatch('replay-check');
    const b = runMatch('replay-check');
    expect(b.hands).toBe(a.hands);
    expect(b.actions).toBe(a.actions);
    expect(b.m.stacks).toEqual(a.m.stacks);
    expect(JSON.stringify(b.m.hand)).toBe(JSON.stringify(a.m.hand));
  });
});
