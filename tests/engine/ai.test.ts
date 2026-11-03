import { describe, expect, it } from 'vitest';
import { parseCards } from '../../src/engine/cards';
import { chenScore, createAI, type Difficulty, estimateRangeTop, evCall, evRaise, handPercentile, potOdds, softmax } from '../../src/engine/ai';
import { applyAction, createMatch, DEFAULT_CONFIG, type LoggedAction, startHand, toPlayerView } from '../../src/engine/game';
import { createRng } from '../../src/engine/rng';
import { randomAction, stackDeck } from './gameHelpers';

const c = parseCards;
const LEVELS: Difficulty[] = ['easy', 'normal', 'hard'];

describe('AI 수학', () => {
  it('팟 오즈와 콜 EV', () => {
    expect(potOdds(1000, 500)).toBeCloseTo(1 / 3);
    expect(potOdds(1000, 0)).toBe(0);
    // 승률이 팟 오즈와 같으면 콜 EV = 0
    expect(evCall(1 / 3, 1000, 500)).toBeCloseTo(0);
    expect(evCall(0.5, 1000, 500)).toBeCloseTo(250);
  });
  it('레이즈 EV: 상대가 항상 접으면 팟, 항상 콜하면 콜 EV와 같은 꼴', () => {
    expect(evRaise({ foldProb: 1, equityWhenCalled: 0, pot: 800, myAdd: 400, oppCall: 400 })).toBe(800);
    expect(evRaise({ foldProb: 0, equityWhenCalled: 0.5, pot: 800, myAdd: 400, oppCall: 400 })).toBeCloseTo(0.5 * 1600 - 400);
  });
  it('softmax는 합이 1이고 온도가 낮을수록 최댓값에 몰린다', () => {
    const p = softmax([1, 2, 3], 1);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(softmax([1, 2, 3], 0.1)[2]).toBeGreaterThan(0.99);
  });
});

describe('Chen 공식과 레인지', () => {
  it('알려진 점수: AA 20, AKs 12, 72o -1, 22 5', () => {
    expect(chenScore(...(c('As Ah') as [number, number]))).toBe(20);
    expect(chenScore(...(c('As Ks') as [number, number]))).toBe(12);
    expect(chenScore(...(c('7c 2d') as [number, number]))).toBe(-1);
    expect(chenScore(...(c('2c 2d') as [number, number]))).toBe(5);
  });
  it('백분위: AA는 최상위, 72o는 하위', () => {
    expect(handPercentile(...(c('As Ah') as [number, number]))).toBe(1);
    expect(handPercentile(...(c('7c 2d') as [number, number]))).toBeLessThan(0.1);
  });
  it('상대가 레이즈를 거듭할수록 레인지가 좁아진다', () => {
    const act = (kind: LoggedAction['kind'], street: LoggedAction['street'] = 'preflop'): LoggedAction => ({
      seat: 0, street, kind, amount: 1000, to: 1000, allIn: false, potAfter: 2000,
    });
    const none = estimateRangeTop([], 0);
    const one = estimateRangeTop([act('raise')], 0);
    const two = estimateRangeTop([act('raise'), act('raise')], 0);
    expect(none).toBe(1);
    expect(one).toBeLessThan(none);
    expect(two).toBeLessThan(one);
  });
});

describe('AI 결정', () => {
  it('세 난이도 모두 무작위 상황 수천 번에서 항상 합법 행동만 고른다', () => {
    for (const level of LEVELS) {
      const ai = createAI(level, `legal-${level}`);
      const rng = createRng(`opp-${level}`);
      let m = createMatch(DEFAULT_CONFIG, `legal-${level}`);
      let decisions = 0;
      while (decisions < 600) {
        if (m.winner !== null) m = createMatch(DEFAULT_CONFIG, `legal-${level}-${decisions}`);
        m = startHand(m).state;
        while (!m.hand!.result) {
          const s = m.hand!.toAct!;
          // 합법이 아니면 applyAction이 예외를 던진다
          const action = s === 1 ? ai.decide(toPlayerView(m, 1)).action : randomAction(toPlayerView(m, 0).legal!, rng);
          m = applyAction(m, s, action).state;
          if (s === 1) decisions++;
        }
        ai.observe(m.hand!.log, 1);
      }
    }
  }, 60_000);

  it('넛(로열)에서는 절대 폴드하지 않는다', () => {
    const deck = stackDeck('Ah Kh', '2c 7d', 'Qh Jh Th 3s 4d');
    for (const level of LEVELS) {
      for (let i = 0; i < 30; i++) {
        let m = startHand(createMatch(DEFAULT_CONFIG, `nuts-${i}`, { firstDealer: 0, deckFor: () => deck })).state;
        m = applyAction(m, 0, { type: 'call' }).state;
        m = applyAction(m, 1, { type: 'check' }).state; // 플랍 (좌석 1이 먼저)
        m = applyAction(m, 1, { type: 'check' }).state;
        m = applyAction(m, 0, { type: 'allin' }).state; // 상대 올인
        const d = createAI(level, `nuts-${level}-${i}`).decide(toPlayerView(m, 1));
        expect(d.action.type).not.toBe('fold');
        // 쉬움은 일부러 노이즈를 섞으므로 노이즈 전 추정값으로 확인
        expect(d.rationale.rawEquity).toBeGreaterThan(0.99);
      }
    }
  });

  it('리버에서 쓰레기 패로 큰 올인을 받으면 대부분 폴드한다', () => {
    const deck = stackDeck('7c 2d', 'Ah Kh', 'As Kd 9s 4h Qc');
    for (const level of ['normal', 'hard'] as const) {
      let folds = 0;
      for (let i = 0; i < 40; i++) {
        let m = startHand(createMatch(DEFAULT_CONFIG, `trash-${i}`, { firstDealer: 0, deckFor: () => deck })).state;
        m = applyAction(m, 0, { type: 'call' }).state;
        m = applyAction(m, 1, { type: 'check' }).state; // 프리플랍 BB 체크
        for (let k = 0; k < 2; k++) {
          // 플랍·턴 체크 체크
          m = applyAction(m, 1, { type: 'check' }).state;
          m = applyAction(m, 0, { type: 'check' }).state;
        }
        m = applyAction(m, 1, { type: 'check' }).state;
        m = applyAction(m, 0, { type: 'allin' }).state;
        if (createAI(level, `trash-${level}-${i}`).decide(toPlayerView(m, 1)).action.type === 'fold') folds++;
      }
      expect(folds / 40).toBeGreaterThan(0.85);
    }
  });

  it('같은 시드면 같은 결정, 근거에 후보별 EV와 확률이 담긴다', () => {
    const m = startHand(createMatch(DEFAULT_CONFIG, 'det', { firstDealer: 1 })).state;
    const a = createAI('hard', 'same').decide(toPlayerView(m, 1));
    const b = createAI('hard', 'same').decide(toPlayerView(m, 1));
    expect(a).toEqual(b);
    const total = a.rationale.candidates.reduce((s, x) => s + x.prob, 0);
    expect(total).toBeCloseTo(1);
    expect(a.rationale.candidates.length).toBeGreaterThanOrEqual(2);
    expect(a.rationale.note.length).toBeGreaterThan(0);
  });

  it('쉬움은 승률 추정에 노이즈가 있고 어려움은 없다', () => {
    const m = startHand(createMatch(DEFAULT_CONFIG, 'noise', { firstDealer: 1 })).state;
    const diffs = (level: Difficulty) =>
      Array.from({ length: 20 }, (_, i) => {
        const r = createAI(level, `n${i}`).decide(toPlayerView(m, 1)).rationale;
        return Math.abs(r.equity - r.rawEquity);
      });
    expect(Math.max(...diffs('hard'))).toBe(0);
    expect(diffs('easy').reduce((a, b) => a + b, 0) / 20).toBeGreaterThan(0.02);
  });
});
