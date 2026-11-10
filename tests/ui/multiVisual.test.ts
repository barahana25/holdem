import { describe, expect, it } from 'vitest';
import type { MatchConfig } from '../../src/engine/game';
import { applyMultiAction, createMultiMatch, getMultiLegal, type MEvent, startMultiHand } from '../../src/engine/multi';
import { createRng } from '../../src/engine/rng';
import { HIDDEN_CARD } from '../../src/online/protocol';
import { eventsFor, rotateArr } from '../../src/online/remap';
import { applyMultiStep, expandMultiEvents, initialMultiVisual, multiSoundsForStep, multiStepDuration } from '../../src/ui/director/multiVisual';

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
          // 올인이 없었으니 연출 표시도 없다
          expect(v.allIn.some(Boolean)).toBe(false);
        }
      }
    }
  });

  // ── 올인·승리 연출 (D-054) ──
  it('3인 모두 올인 런아웃: 보드 전에 쇼다운 카드가 공개(revealAll)되고 한 장씩 뒤집히며, 승자는 큰 승리', () => {
    const n = 3;
    let m = createMultiMatch(FLAT, 'mv-allin', n, { firstButton: 0 });
    const events: MEvent[] = [];
    const r = startMultiHand(m);
    m = r.state;
    events.push(...r.events);
    while (!m.hand!.result) {
      const s = applyMultiAction(m, m.hand!.toAct!, { type: 'allin' });
      m = s.state;
      events.push(...s.events);
    }
    const viewer = 1;
    const steps = expandMultiEvents(eventsFor(events, viewer, n));
    const firstStreet = steps.findIndex((s) => s.kind === 'engine' && s.event.t === 'street');
    const pre = steps[firstStreet - 1]!;
    expect(pre.kind).toBe('revealAll');
    expect(steps.filter((s) => s.kind === 'revealOne')).toHaveLength(5);
    expect(steps.some((s) => s.kind === 'revealBoard')).toBe(false);
    // revealAll 직후: 쇼다운에 나올 모든 사람의 홀카드가 실제 카드로 앞면
    const atReveal = steps.slice(0, firstStreet).reduce(applyMultiStep, initialMultiVisual(n));
    const shownSeats = pre.kind === 'revealAll' ? pre.hands.map((h) => h.seat) : [];
    for (const s of shownSeats) {
      const hole = atReveal.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === s);
      expect(hole.every((c) => c.faceUp && c.card !== HIDDEN_CARD)).toBe(true);
    }
    expect(atReveal.allIn.every(Boolean)).toBe(true);
    const end = steps.reduce(applyMultiStep, initialMultiVisual(n));
    expect(end.stacks).toEqual(rotateArr(m.stacks, viewer));
    // 쇼다운 승자가 한 명이면 큰 승리 (사이드 팟이 없어 15,000 전부)
    const winners = end.lastWin!.seats;
    expect(end.lastWin!.amount).toBeGreaterThan(0);
    if (winners.length === 1) expect(end.lastWin!.big).toBe(true);
    const award = steps.find((s) => s.kind === 'engine' && s.event.t === 'award')!;
    if (winners.length === 1) expect(multiStepDuration(award, end)).toBeGreaterThan(multiStepDuration(award));
    // 정리하면 비워진다
    const cleaned = applyMultiStep(end, { kind: 'cleanup' });
    expect(cleaned.lastWin).toBeNull();
    expect(cleaned.allIn.some(Boolean)).toBe(false);
  });
});
