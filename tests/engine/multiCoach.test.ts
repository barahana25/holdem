import { describe, expect, it } from 'vitest';
import { type Card, parseCards } from '../../src/engine/cards';
import { reviewMultiHand } from '../../src/engine/coach';
import { fullDeck } from '../../src/engine/deck';
import type { Action, MatchConfig } from '../../src/engine/game';
import {
  applyMultiAction,
  buildMultiHandRecord,
  createMultiMatch,
  getMultiLegal,
  leaveMulti,
  type MEvent,
  type MLegal,
  type MMatchState,
  multiDeckFromRecord,
  multiToStatHand,
  startMultiHand,
} from '../../src/engine/multi';
import { summarize } from '../../src/engine/stats';
import { createRng, type Rng } from '../../src/engine/rng';

const FLAT: MatchConfig = { startingStack: 10_000, blindLevels: [[50, 100]], handsPerLevel: null };

function deckFor(n: number, button: number, holes: Record<number, string>, board: string): Card[] {
  const order = Array.from({ length: n }, (_, k) => (button + 1 + k) % n);
  const fixed = new Map(Object.entries(holes).map(([s, h]) => [Number(s), parseCards(h)]));
  const bd = parseCards(board);
  const used = new Set([...[...fixed.values()].flat(), ...bd]);
  const filler = fullDeck().filter((c) => !used.has(c));
  const take = () => filler.shift()!;
  const deck: Card[] = [];
  for (const i of [0, 1]) for (const s of order) deck.push(fixed.get(s)?.[i] ?? take());
  deck.push(take(), bd[0]!, bd[1]!, bd[2]!, take(), bd[3]!, take(), bd[4]!);
  return [...deck, ...filler];
}

function record(m: MMatchState, events: MEvent[], id = 'r') {
  return buildMultiHandRecord({ id, matchId: 'mm', hand: m.hand!, events, names: Array.from({ length: m.n }, (_, i) => `p${i}`), startedAt: 1, endedAt: 2 });
}

describe('다인원 기록', () => {
  it('남의 카드는 쇼다운에서 공개된 것만 담는다', () => {
    const deck = deckFor(3, 2, { 0: '7c 2d', 1: 'As Ah', 2: 'Ks Kh' }, 'Ad Kd 9c 4h 3s');
    let m = startMultiHand(createMultiMatch(FLAT, 'rec', 3, { firstButton: 2, deckFor: () => deck })).state;
    // 버튼 2 → SB 0, BB 1, UTG 2. 2 콜, 0 폴드, 1 체크 → 1·2만 쇼다운
    const events: MEvent[] = [];
    const go = (a: Action) => {
      const r = applyMultiAction(m, m.hand!.toAct!, a);
      m = r.state;
      events.push(...r.events);
    };
    go({ type: 'call' });
    go({ type: 'fold' });
    go({ type: 'check' });
    while (!m.hand!.result) go({ type: 'check' });
    const rec = record(m, events);
    expect(rec.hole[0]).toEqual(['7c', '2d']);
    expect(rec.hole[1]).toEqual(['As', 'Ah']);
    expect(rec.hole[2]).toEqual(['Ks', 'Kh']);
    expect(rec.result.showdown).toBe(false);
    expect(rec.result.humanFoldStreet).toBe('preflop');
    expect(rec.result.playerDelta).toBe(-50);
    const st = multiToStatHand(rec);
    expect(st.result.winner).toBe(1);
    expect(summarize([st], []).folds.preflop).toBe(1);
  });

  it('폴드로 끝나면 남의 카드는 비어 있고, 덱 복원은 내 카드·보드를 제자리에 둔다', () => {
    const deck = deckFor(4, 0, { 0: 'Qs Qh' }, '2c 3d 8h Jc 5s');
    let m = startMultiHand(createMultiMatch(FLAT, 'rec2', 4, { firstButton: 0, deckFor: () => deck })).state;
    // UTG 3 폴드, 버튼 0 레이즈 300, SB·BB 폴드
    m = applyMultiAction(m, 3, { type: 'fold' }).state;
    m = applyMultiAction(m, 0, { type: 'raise', to: 300 }).state;
    m = applyMultiAction(m, 1, { type: 'fold' }).state;
    m = applyMultiAction(m, 2, { type: 'fold' }).state;
    const rec = record(m, []);
    expect(rec.hole.slice(1)).toEqual([[], [], []]);
    expect(rec.result.winners).toEqual([0]);
    const d = multiDeckFromRecord(rec);
    expect(new Set(d).size).toBe(52);
    // 배분 순서: 1, 2, 3, 0 → 내 카드는 4번째·8번째
    expect([d[3], d[7]]).toEqual(parseCards('Qs Qh'));
  });
});

describe('다인원 코치', () => {
  it('3인 팟 리버에서 아무것도 없이 큰 베팅을 콜하면 손해 콜', () => {
    // 나(0) 7♣2♦, 1 AA, 2 KK, 보드 A♦K♦9♣4♥3♠
    const deck = deckFor(3, 2, { 0: '7c 2d', 1: 'As Ah', 2: 'Ks Kh' }, 'Ad Kd 9c 4h 3s');
    let m = startMultiHand(createMultiMatch(FLAT, 'mc', 3, { firstButton: 2, deckFor: () => deck })).state;
    const events: MEvent[] = [];
    const go = (a: Action) => {
      const r = applyMultiAction(m, m.hand!.toAct!, a);
      m = r.state;
      events.push(...r.events);
    };
    // 프리플랍: 2 콜, 0(SB) 콜, 1(BB) 체크
    go({ type: 'call' });
    go({ type: 'call' });
    go({ type: 'check' });
    // 플랍·턴: 모두 체크 (0, 1, 2 순)
    for (let i = 0; i < 6; i++) go({ type: 'check' });
    // 리버: 0 체크, 1 베팅 300(팟 크기), 2 폴드, 0 콜
    go({ type: 'check' });
    go({ type: 'raise', to: 300 });
    go({ type: 'fold' });
    go({ type: 'call' });
    const rv = reviewMultiHand(record(m, events), { samples: 1500 });
    const myActs = m.hand!.log.filter((a) => a.seat === 0);
    expect(rv.decisions).toHaveLength(myActs.length);
    const last = rv.decisions.at(-1)!;
    expect(last.street).toBe('river');
    expect(last.taken.kind).toBe('call');
    expect(last.equity).toBeLessThan(0.15);
    expect(last.tag).toBe('loose-call');
    expect(['mistake', 'blunder']).toContain(last.verdict);
    expect(last.oppAhead).toBeNull();
    // 리버는 상대 1명만 남았으므로 인원 표시 없음, 플랍은 3인 팟이므로 표시
    expect(last.situation).not.toContain('👥');
    expect(rv.decisions.find((d) => d.street === 'flop')!.situation).toContain('👥 상대 2명');
  });

  it('무작위 다인원 핸드: 기록 → 평가가 항상 끝나고, 퇴장 폴드도 재현된다', () => {
    const rng: Rng = createRng('mc-fuzz');
    const pick = (l: MLegal): Action => {
      const o: Action[] = [];
      if (l.canFold && rng.next() < 0.5) o.push({ type: 'fold' });
      if (l.canCheck) o.push({ type: 'check' });
      if (l.canCall) o.push({ type: 'call' });
      if (l.canRaise) o.push({ type: 'raise', to: l.minRaiseTo! });
      return o[rng.int(o.length)]!;
    };
    for (const n of [3, 6, 9]) {
      let m = createMultiMatch(FLAT, `fz${n}`, n, { firstButton: 0 });
      for (let hand = 0; hand < 6 && m.winner === null; hand++) {
        const events: MEvent[] = [];
        const s = startMultiHand(m);
        m = s.state;
        events.push(...s.events);
        let leftOne = false;
        while (!m.hand!.result) {
          // 가끔 차례가 아닌 사람이 나간다
          if (!leftOne && rng.next() < 0.05) {
            const cand = m.hand!.inHand.map((x, i) => i).filter((i) => i !== 0 && i !== m.hand!.toAct && !m.hand!.folded[i] && !m.left[i]);
            if (cand.length) {
              const r = leaveMulti(m, cand[0]!);
              m = r.state;
              events.push(...r.events);
              leftOne = true;
              continue;
            }
          }
          const r = applyMultiAction(m, m.hand!.toAct!, pick(getMultiLegal(m.hand!)));
          m = r.state;
          events.push(...r.events);
        }
        const rv = reviewMultiHand(record(m, events, `${n}-${hand}`), { samples: 300 });
        const mine = m.hand!.log.filter((a) => a.seat === 0 && a.kind !== 'fold').length + m.hand!.log.filter((a) => a.seat === 0 && a.kind === 'fold').length;
        expect(rv.decisions).toHaveLength(mine);
        for (const d of rv.decisions) {
          expect(d.lossBB).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(d.equity)).toBe(true);
        }
        if (m.winner !== null) break;
      }
    }
  });
});
