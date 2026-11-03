import { describe, expect, it } from 'vitest';
import type { MatchConfig } from '../../src/engine/game';
import { applyMultiAction, createMultiMatch, getMultiLegal, type MEvent, startMultiHand } from '../../src/engine/multi';
import { createRng } from '../../src/engine/rng';
import { HIDDEN_CARD } from '../../src/online/protocol';
import { eventsFor, rotateArr } from '../../src/online/remap';
import { applyMultiStep, expandMultiEvents, initialMultiVisual, multiSoundsForStep } from '../../src/ui/director/multiVisual';

const FLAT: MatchConfig = { startingStack: 5_000, blindLevels: [[50, 100]], handsPerLevel: null };

describe('다인원 연출 감독', () => {
  it('어느 좌석에서 보든 핸드가 끝나면 화면 스택 = 엔진 스택(회전), 팟·베팅 0, 쇼다운 카드는 실제 카드', () => {
    const rng = createRng('mv');
    for (const n of [3, 6, 9]) {
      let m = createMultiMatch(FLAT, `mv${n}`, n, { firstButton: 0 });
      for (let hand = 0; hand < 5 && m.winner === null; hand++) {
        const events: MEvent[] = [];
        const r = startMultiHand(m);
        m = r.state;
        events.push(...r.events);
        while (!m.hand!.result) {
          const l = getMultiLegal(m.hand!);
          // 쇼다운까지 가도록 체크·콜 위주
          const a = l.canCheck ? { type: 'check' as const } : rng.next() < 0.8 ? { type: 'call' as const } : { type: 'fold' as const };
          const s = applyMultiAction(m, m.hand!.toAct!, a);
          m = s.state;
          events.push(...s.events);
        }
        for (const viewer of [0, Math.floor(n / 2), n - 1]) {
          const steps = expandMultiEvents(eventsFor(events, viewer, n));
          let v = initialMultiVisual(n);
          for (const st of steps) {
            const prev = v;
            v = applyMultiStep(v, st);
            expect(Array.isArray(multiSoundsForStep(st, prev))).toBe(true);
          }
          expect(v.stacks).toEqual(rotateArr(m.stacks, viewer));
          expect(v.pot).toBe(0);
          expect(v.bets.every((b) => b === 0)).toBe(true);
          // 내 카드는 앞면
          expect(v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === 0).every((c) => c.faceUp && c.card !== HIDDEN_CARD)).toBe(true);
          // 쇼다운에서 공개된 사람의 카드는 실제 카드
          for (const sh of m.hand!.result!.shown) {
            const d = (sh.seat - viewer + n) % n;
            const shown = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === d).map((c) => c.card);
            expect(shown).toEqual(sh.hole);
          }
          // 폴드한 사람 카드는 가려진 채 버림 더미로
          for (const c of v.cards) if (c.loc.at === 'muck') expect(c.faceUp).toBe(false);
        }
      }
    }
  });
});
