import { describe, expect, it } from 'vitest';
import { accuracyOf, brilliantReason, buildCoachReport, classify, reviewHand, scoreOf, severityOf, TAG_INFO, verdictOf } from '../../src/engine/coach';
import { type Action, applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, type Seat, startHand } from '../../src/engine/game';
import { parseCards } from '../../src/engine/cards';
import { buildHandRecord, deckFromRecord, type HandRecord, replayHand, sameOutcome } from '../../src/engine/records';
import { stackDeck } from './gameHelpers';
import { playRecorded } from './recordHelpers';

/**
 * 시나리오 기록: 사람(좌석 0)이 딜러(SB). 덱을 쌓아 원하는 카드를 주고 행동을 그대로 적용한다.
 * stackDeck(bbHole, sbHole, board) — BB는 AI(좌석 1), SB는 사람(좌석 0)
 */
function scripted(aiHole: string, humanHole: string, board: string, actions: [Seat, Action][]): HandRecord {
  const deck = stackDeck(aiHole, humanHole, board);
  let m = createMatch(DEFAULT_CONFIG, 'coach-scenario', { firstDealer: 0, deckFor: () => deck });
  const events: GameEvent[] = [];
  const r = startHand(m);
  m = r.state;
  events.push(...r.events);
  for (const [seat, a] of actions) {
    expect(m.hand!.toAct).toBe(seat);
    const s = applyAction(m, seat, a);
    m = s.state;
    events.push(...s.events);
  }
  expect(m.hand!.result).not.toBeNull();
  return buildHandRecord({ id: 'scn', matchId: 'scn', hand: m.hand!, events, startedAt: 0, endedAt: 1, equity: [], aiDecisions: [] });
}

const H: Seat = 0;
const A: Seat = 1;
// 프리플랍: SB(사람) 콜 → BB(AI) 체크 → 플랍
const limp: [Seat, Action][] = [[H, { type: 'call' }], [A, { type: 'check' }]];
// 플랍부터 사람이 먼저가 아니라 BB(AI)가 먼저 행동한다 (딜러가 뒤)

describe('AI 코치 — 결정 평가', () => {
  it('팟 오즈보다 훨씬 낮은 승률의 리버 콜은 손해 콜로 분류된다', () => {
    // 사람 7♣2♦, 보드 A♠K♠Q♥J♦9♣ (아무것도 없음). AI가 리버에 팟 베팅, 사람이 콜
    const rec = scripted('As Ah', '7c 2d', 'Ad Ks Qh Jd 9c', [
      ...limp,
      [A, { type: 'check' }], [H, { type: 'check' }], // 플랍
      [A, { type: 'check' }], [H, { type: 'check' }], // 턴
      [A, { type: 'raise', to: 1000 }], [H, { type: 'call' }], // 리버
    ]);
    const rv = reviewHand(rec);
    const call = rv.decisions.at(-1)!;
    expect(call.street).toBe('river');
    expect(call.taken.kind).toBe('call');
    // 상대도 아무것도 없으면 보드로 비기므로(찹 0.5) 승률이 0은 아니다
    expect(call.equity).toBeLessThan(0.25);
    expect(call.tag).toBe('loose-call');
    expect(call.lossBB).toBeGreaterThan(1);
    // BB로는 1.2BB지만 팟의 약 30%를 잃는 결정 → 팟 척도로 실수
    expect(call.lossPot).toBeGreaterThan(0.2);
    expect(['mistake', 'blunder']).toContain(call.verdict);
    expect(call.bestLabel).toBe('폴드');
    expect(call.note).toContain('콜하려면');
    // 복기 서술: 상황 → 근거 → 정당성
    expect(call.situation).toContain('콜 1,000');
    expect(call.reasoning).toContain('콜 손해');
    expect(call.justification).toContain('추천은 폴드');
    expect(call.justification).toMatch(/[\d,]+ 손해/); // 손실은 칩 단위로 (D-045)
    expect(call.justification).not.toContain('BB');
    expect(call.loss).toBeCloseTo(call.lossBB * call.bb, 6);
    // 결과 참고: 실제로 상대가 앞서 있었다
    expect(call.oppAhead).toBe(true);
    expect(rv.score).toBeLessThan(90);
  });

  it('넛에 가까운 패로 작은 베팅에 폴드하면 과한 폴드', () => {
    // 사람 A♠A♦, 보드 A♥K♣2♦ → 셋. AI가 플랍에 작은 베팅, 사람이 폴드
    const rec = scripted('Qs Jh', 'As Ad', 'Ah Kc 2d', [...limp, [A, { type: 'raise', to: 500 }], [H, { type: 'fold' }]]);
    const rv = reviewHand(rec);
    const fold = rv.decisions.at(-1)!;
    expect(fold.taken.kind).toBe('fold');
    expect(fold.equity).toBeGreaterThan(0.85);
    expect(fold.tag).toBe('tight-fold');
    expect(['mistake', 'blunder']).toContain(fold.verdict);
    expect(fold.lossBB).toBeGreaterThan(1);
  });

  it('승률이 거의 없는 패로 큰 베팅에 접는 것은 좋은 선택', () => {
    const rec = scripted('As Ah', '7c 2d', 'Ad Ks Qh Jd 9c', [
      ...limp,
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'raise', to: 1000 }], [H, { type: 'fold' }],
    ]);
    const fold = reviewHand(rec).decisions.at(-1)!;
    expect(['best', 'brilliant']).toContain(fold.verdict);
    expect(fold.isBest).toBe(true);
    expect(fold.justification).toMatch(/좋은 선택|💎/);
    expect(fold.tag).toBeNull();
    expect(fold.lossBB).toBe(0);
    expect(fold.accuracy).toBe(100);
  });

  it('강한 패를 체크만 하면 소극적 플레이로 본다 (베팅 EV > 체크 EV)', () => {
    // 사람 A♠A♦, 보드 A♥K♣2♦. AI 체크, 사람 체크 → 턴부터는 폴드로 마무리
    const rec = scripted('Qs Jh', 'As Ad', 'Ah Kc 2d 5s 8c', [
      ...limp,
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'raise', to: 2000 }], [H, { type: 'fold' }],
    ]);
    const rv = reviewHand(rec);
    const check = rv.decisions.find((d) => d.street === 'flop')!;
    expect(check.taken.kind).toBe('check');
    expect(check.tag).toBe('passive');
    expect(check.bestLabel).toMatch(/베팅/);
    expect(check.evBest).toBeGreaterThan(check.evTaken);
  });

  it('깊은 스택에서 약한 패로 프리플랍 올인하면 주의 문구가 붙고 손실로 집계된다', () => {
    const rec = scripted('Kd Kh', '7c 2d', '', [[H, { type: 'allin' }], [A, { type: 'fold' }]]);
    const d = reviewHand(rec).decisions[0]!;
    expect(d.taken.allIn).toBe(true);
    expect(d.caveat).not.toBeNull();
    expect(d.caveat).toMatch(/올인/); // 팟 대비 과대 올인 안내가 먼저 붙는다
    expect(d.caveat!.length).toBeLessThan(40);
    expect(d.tag).toBe('aggressive');
    expect(d.severity).toBeGreaterThanOrEqual(0.25);
    expect(d.note).toBe(d.caveat);
  });

  it('리버 넛의 작은 베팅: 팟의 2배가 넘는 올인은 최선 후보에서 빠진다', () => {
    // 사람 A♠A♦, 보드 A♥A♣2♦5♠8♣ (포카드). 리버에 500 베팅 → AI 폴드
    const rec = scripted('Qs Jh', 'As Ad', 'Ah Ac 2d 5s 8c', [
      ...limp,
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'check' }], [H, { type: 'raise', to: 500 }], [A, { type: 'fold' }],
    ]);
    const bet = reviewHand(rec).decisions.at(-1)!;
    expect(bet.street).toBe('river');
    const allin = bet.options.find((o) => o.action.type === 'allin');
    expect(allin?.gated).toBe(true);
    expect(bet.bestLabel).not.toMatch(/올인/);
    expect(bet.lossBB).toBeLessThan(3);
  });

  it('팟의 2배가 넘는 올인을 하면 주의 문구가 붙는다', () => {
    const rec = scripted('Qs Jh', 'As Ad', 'Ah Ac 2d 5s 8c', [
      ...limp,
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'check' }], [H, { type: 'check' }],
      [A, { type: 'check' }], [H, { type: 'allin' }], [A, { type: 'fold' }],
    ]);
    const d = reviewHand(rec).decisions.at(-1)!;
    expect(d.caveat).toContain('올인');
    expect(d.severity).toBeGreaterThanOrEqual(0.25);
  });

  it('후보에 없는 금액의 레이즈도 같은 공식으로 EV를 매긴다', () => {
    const rec = scripted('Qs Jh', 'As Ad', 'Ah Kc 2d', [...limp, [A, { type: 'check' }], [H, { type: 'raise', to: 777 }], [A, { type: 'fold' }]]);
    const bet = reviewHand(rec).decisions.find((d) => d.street === 'flop')!;
    expect(bet.taken.to).toBe(777);
    expect(Number.isFinite(bet.evTaken)).toBe(true);
    expect(bet.evTaken).toBeGreaterThan(0);
    // 넛급 패의 작은 베팅: 더 큰 베팅이 조금 낫다(크기 아쉬움)지만 큰 실수는 아니다
    expect(bet.lossBB).toBeLessThan(2);
    expect(bet.tag === null || bet.tag === 'sizing').toBe(true);
  });

  it('프리플랍 상대 레이즈에 범위 밖 핸드로 리레이즈하면 문턱 안내가 붙는다', () => {
    const rec = scripted('Kd Kh', '7c 2d', '', [[H, { type: 'call' }], [A, { type: 'raise', to: 1500 }], [H, { type: 'raise', to: 4500 }], [A, { type: 'fold' }]]);
    const d = reviewHand(rec).decisions.find((d) => d.taken.kind === 'raise')!;
    expect(d.caveat).toContain('리레이즈');
    expect(d.tag).toBe('aggressive');
  });
});

describe('AI 코치 — 기록 전체', () => {
  const { hands } = playRecorded('coach-rec', 25);
  const reviews = hands.map((h) => reviewHand(h, { samples: 800 }));

  it('사람(좌석 0)의 행동 수만큼 결정이 나오고 점수는 0~100', () => {
    for (const [i, h] of hands.entries()) {
      const rv = reviews[i]!;
      expect(rv.decisions).toHaveLength(h.actions.filter((a) => a.seat === 0).length);
      if (rv.decisions.length) {
        expect(rv.score).toBeGreaterThanOrEqual(0);
        expect(rv.score).toBeLessThanOrEqual(100);
        expect(rv.score).toBe(scoreOf(rv.severity));
      } else expect(rv.score).toBeNull();
      for (const d of rv.decisions) {
        expect(d.lossBB).toBeGreaterThanOrEqual(0);
        expect(d.severity).toBeCloseTo(severityOf(d.lossBB, d.lossPot), 9);
        expect(d.evBest).toBeGreaterThanOrEqual(d.options.filter((o) => !o.gated).reduce((m, o) => Math.max(m, o.ev), -Infinity));
        expect(d.actionIndex).toBeGreaterThanOrEqual(0);
        expect(h.actions[d.actionIndex]).toEqual(d.taken);
      }
    }
  });

  it('같은 기록을 두 번 평가하면 같은 결과 (시드 고정)', () => {
    expect(reviewHand(hands[0]!, { samples: 800 })).toEqual(reviews[0]);
  });

  it('기록에서 복원한 덱은 홀카드·보드와 일치한다', () => {
    const h = hands.find((x) => x.board.length === 5)!;
    const deck = deckFromRecord(h);
    expect(new Set(deck).size).toBe(52);
    const bbSeat = h.dealer === 0 ? 1 : 0;
    expect([deck[0], deck[2]]).toEqual(parseCards(h.hole[bbSeat].join(' ')));
    expect([deck[1], deck[3]]).toEqual(parseCards(h.hole[h.dealer].join(' ')));
    expect([deck[5], deck[6], deck[7], deck[9], deck[11]]).toEqual(parseCards(h.board.join(' ')));
    // 시드로 복원한 리플레이와 코치의 재구성이 같은 결과를 낸다
    expect(sameOutcome(replayHand(h), h.events)).toBe(true);
  });

  it('리포트: 손실 합·태그 비율·이동 평균이 맞는다', () => {
    const rep = buildCoachReport(reviews);
    expect(rep.handsReviewed).toBe(hands.length);
    expect(rep.decisions).toBe(reviews.reduce((s, r) => s + r.decisions.length, 0));
    expect(rep.totalLossBB).toBeCloseTo(reviews.reduce((s, r) => s + r.lossBB, 0), 6);
    // 태그 비율은 전체 손실 대비 (태그 없는 작은 손실도 전체에 포함되므로 합은 1 이하)
    const shareSum = rep.byTag.reduce((s, t) => s + t.share, 0);
    expect(shareSum).toBeGreaterThan(0);
    expect(shareSum).toBeLessThanOrEqual(1 + 1e-9);
    expect(rep.byTag.reduce((s, t) => s + t.lossBB, 0)).toBeCloseTo(shareSum * rep.totalLossBB, 6);
    expect(rep.scoreSeries).toHaveLength(rep.handsScored);
    // 이동 평균 검산 (최근 10개)
    rep.scoreSeries.forEach((p, i) => {
      const w = rep.scoreSeries.slice(Math.max(0, i - 9), i + 1).map((x) => x.score);
      expect(p.rolling).toBeCloseTo(w.reduce((a, b) => a + b, 0) / w.length, 6);
    });
    expect(rep.worstDecisions.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < rep.worstDecisions.length; i++) expect(rep.worstDecisions[i - 1]!.decision.severity).toBeGreaterThanOrEqual(rep.worstDecisions[i]!.decision.severity);
    for (const w of rep.weaknesses) {
      expect(w.title).toBe(TAG_INFO[w.tag].title);
      expect(w.examples.length).toBeGreaterThan(0);
      expect(w.examples.every((e) => e.decision.tag === w.tag)).toBe(true);
    }
    const v = rep.verdictCounts;
    expect(v.brilliant + v.best + v.excellent + v.good + v.inaccuracy + v.mistake + v.blunder).toBe(rep.decisions);
    expect(rep.avgAccuracy).toBeGreaterThan(0);
    expect(rep.avgAccuracy).toBeLessThanOrEqual(100);
    for (const r of reviews) for (const d of r.decisions) if (d.isBest) expect(['best', 'brilliant']).toContain(d.verdict);
  });

  it('빈 입력도 안전하다', () => {
    const rep = buildCoachReport([]);
    expect(rep.avgScore).toBeNull();
    expect(rep.lossPer100).toBeNull();
    expect(rep.weaknesses).toEqual([]);
  });
});

describe('AI 코치 — 판정 규칙', () => {
  it('심각도: BB 척도와 팟 척도 중 나쁜 쪽', () => {
    expect(severityOf(2, 0)).toBe(1); // 2BB 손실 = 실수 문턱
    expect(severityOf(0, 0.2)).toBe(1); // 팟의 20% 손실 = 실수 문턱
    expect(severityOf(0.2, 0.3)).toBeCloseTo(1.5);
  });

  it('판정 구간 (체스 복기식)', () => {
    expect(verdictOf(3, false, false)).toBe('blunder');
    expect(verdictOf(1.2, false, false)).toBe('mistake');
    expect(verdictOf(0.4, false, false)).toBe('inaccuracy');
    expect(verdictOf(0.15, false, false)).toBe('good');
    expect(verdictOf(0.05, false, false)).toBe('excellent');
    expect(verdictOf(0, true, false)).toBe('best');
    expect(verdictOf(0, true, true)).toBe('brilliant');
    expect(accuracyOf(0)).toBe(100);
    expect(accuracyOf(1)).toBeCloseTo(60.65, 1);
    expect(scoreOf(1)).toBe(85);
    expect(scoreOf(2.5)).toBe(63); // 62.5 반올림
    expect(scoreOf(10)).toBe(0);
  });

  it('탁월 판정의 네 가지 근거', () => {
    const base = { street: 'river' as const, pot: 2000, callAmount: 1000, potOdds: 1 / 3 };
    expect(brilliantReason({ ...base, kind: 'fold', equity: 0.25, equityVsRandom: 0.62 })).toMatch(/읽고 접은 좋은 폴드/);
    expect(brilliantReason({ ...base, kind: 'fold', equity: 0.25, equityVsRandom: 0.4 })).toBeNull();
    expect(brilliantReason({ ...base, kind: 'call', equity: 0.36, equityVsRandom: null })).toMatch(/맞는 콜/);
    expect(brilliantReason({ ...base, kind: 'call', equity: 0.6, equityVsRandom: null })).toBeNull();
    expect(brilliantReason({ ...base, street: 'preflop', kind: 'call', equity: 0.36, equityVsRandom: null })).toBeNull();
    expect(brilliantReason({ ...base, kind: 'bet', equity: 0.2, callAmount: 0, potOdds: 0, equityVsRandom: null })).toMatch(/블러핑/);
    expect(brilliantReason({ ...base, kind: 'bet', equity: 0.6, callAmount: 0, potOdds: 0, equityVsRandom: null })).toMatch(/받아내는 베팅/);
    expect(brilliantReason({ ...base, street: 'flop', kind: 'bet', equity: 0.6, callAmount: 0, potOdds: 0, equityVsRandom: null })).toBeNull();
    expect(brilliantReason({ ...base, kind: 'check', equity: 0.6, equityVsRandom: null })).toBeNull();
  });

  it('분류: 심각도 0.25 미만은 태그 없음', () => {
    const fold = { label: '폴드', action: { type: 'fold' } as const, ev: 0, gated: false };
    const raise = { label: '레이즈', action: { type: 'raise', to: 1000 } as const, ev: 100, gated: false };
    const base = { seat: 0 as Seat, street: 'flop' as const, amount: 0, to: 0, allIn: false, potAfter: 0 };
    expect(classify({ ...base, kind: 'call' }, fold, 0.1, 0.2)).toBeNull();
    expect(classify({ ...base, kind: 'call' }, fold, 1, 0.2)).toBe('loose-call');
    expect(classify({ ...base, kind: 'fold' }, raise, 1, 0.8)).toBe('tight-fold');
    expect(classify({ ...base, kind: 'check' }, raise, 1, 0.8)).toBe('passive');
    expect(classify({ ...base, kind: 'bet' }, fold, 1, 0.2)).toBe('aggressive');
    expect(classify({ ...base, kind: 'bet' }, raise, 1, 0.8)).toBe('sizing');
  });
});
