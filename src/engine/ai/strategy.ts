import { MonteCarlo } from '../equity';
import { type Action, type LoggedAction, other, type PlayerView, type Seat } from '../game';
import { createRng, deriveSeed, type Rng } from '../rng';
import { DIFFICULTY } from './difficulty';
import { buildOptions } from './candidates';
import { clamp, gaussian, potOdds, sampleIndex, softmax } from './math';
import { equityVsRange, estimateRangeTop } from './range';
import type { AIPlayer, CalcDifficulty, Candidate, Decision } from './types';

// 승률·팟 오즈·기대값 기반 AI (D-013)
//  ① 승률 추정 → ② 후보 행동별 EV → ③ BB 단위 EV를 softmax로 확률화
//  ④ 블러핑·슬로우플레이 확률 반영 → ⑤ AI 전용 난수로 선택

interface OpponentStats {
  facedBet: number;
  foldedToBet: number;
  actions: number;
  aggressive: number;
}

export function createCalcAI(difficulty: CalcDifficulty, seed: string): AIPlayer {
  const P = DIFFICULTY[difficulty];
  const rng: Rng = createRng(deriveSeed(seed, 'ai', difficulty));
  const opp: OpponentStats = { facedBet: 0, foldedToBet: 0, actions: 0, aggressive: 0 };

  /** 상대 폴드 성향 (사전분포를 섞은 추정, 평균 0.4) */
  const foldTendency = () => (P.learnOpponent ? (opp.foldedToBet + 2) / (opp.facedBet + 5) : 0.4);
  const aggression = () => (opp.aggressive + 1.5) / (opp.actions + 5);

  function estimateEquity(view: PlayerView): { raw: number; rangeTop: number | null } {
    const oppSeat = other(view.seat);
    const pot = view.pot + view.bets[0] + view.bets[1];
    // 상대가 팟의 절반 이상을 베팅했으면 콜 금액이 현재 팟(베팅 포함)의 1/3 이상이 된다
    const facingBig = (view.legal?.callAmount ?? 0) >= pot / 3;
    if (P.useRange || (P.rangeOnBigBets && facingBig)) {
      const top = estimateRangeTop(view.log, oppSeat, aggression());
      return { raw: equityVsRange(view.hole, view.board, top, P.samples, rng), rangeTop: top };
    }
    const mc = new MonteCarlo({ hero: view.hole, board: view.board, rng });
    mc.run(P.samples);
    return { raw: mc.result().equity, rangeTop: null };
  }

  function decide(view: PlayerView): Decision {
    const legal = view.legal;
    if (!legal) throw new Error('AI 차례가 아니다');
    const me = view.seat;
    const opSeat = other(me);
    const bb = view.bb;
    const pot = view.pot + view.bets[0] + view.bets[1];
    const call = legal.callAmount;

    const { raw, rangeTop } = estimateEquity(view);
    const equity = clamp(raw + (P.equityNoise ? gaussian(rng) * P.equityNoise : 0), 0, 1);
    // 이번 스트리트에 이미 베팅·레이즈한 상대는 리레이즈에 잘 접지 않는다
    const oppAggrThisStreet = view.log.filter((a) => a.seat === opSeat && a.street === view.street && (a.kind === 'bet' || a.kind === 'raise')).length;
    const kFold = clamp(foldTendency() / 0.4, 0.4, 1.8) * 0.55 ** oppAggrThisStreet;

    // ── 후보 행동과 기대값 (AI·코치 공용, candidates.ts) ──
    const cands = buildOptions(view, equity, kFold, P);

    // 넛에 가까우면 폴드 후보 제거 (온도가 높아도 말도 안 되는 폴드는 하지 않는다)
    const isRaise = (c: (typeof cands)[number]) => c.action.type === 'raise' || c.action.type === 'allin';
    const pool = cands.filter((c) => !c.gated && !(equity > 0.9 && c.action.type === 'fold'));
    const probs = softmax(pool.map((c) => c.ev / bb), P.temperature);

    // ── 블러핑 · 슬로우플레이 (일정 확률로 EV 선택을 덮어써 패턴을 숨긴다) ──
    const flags = { bluff: false, slowplay: false };
    let forced: (typeof cands)[number] | undefined;
    const raises = cands.filter(isRaise);
    const passive = pool.find((c) => c.action.type === 'check' || c.action.type === 'call');
    const oppLast = [...view.log].reverse().find((a) => a.seat === opSeat);
    const oppShowedWeakness = !oppLast || oppLast.kind === 'check' || oppLast.kind === 'call';

    if (raises.length && equity < 0.35 && view.street !== 'preflop') {
      // 블러핑: 어려움은 상대가 약함을 보였고 폴드를 잘 할 때 더 자주
      let freq = P.bluffFreq;
      if (P.learnOpponent) freq *= (oppShowedWeakness ? 1.4 : 0.5) * kFold;
      if (rng.next() < freq) {
        // 가장 작은 크기가 아니라 중간 크기로 (너무 작으면 상대가 쉽게 콜한다)
        forced = raises[Math.min(1, raises.length - 1)];
        flags.bluff = true;
      }
    } else if (passive && equity > 0.85 && view.street !== 'river' && rng.next() < P.slowplayFreq) {
      // 슬로우플레이: 아주 강한 패를 약하게 보여 상대 베팅을 유도
      forced = passive;
      flags.slowplay = true;
    }

    const chosen = forced ?? pool[sampleIndex(probs, rng)]!;
    const candidates: Candidate[] = cands.map(({ gated: _gated, ...c }) => {
      const j = pool.indexOf(cands.find((x) => x.label === c.label)!);
      return { ...c, prob: forced ? (c.label === chosen.label ? 1 : 0) : j >= 0 ? probs[j]! : 0 };
    });

    const odds = potOdds(pot, call);
    let note: string;
    if (flags.bluff) note = `블러핑: 승률 ${(equity * 100).toFixed(0)}%로 낮지만 상대를 접게 만들려고 ${chosen.label}`;
    else if (flags.slowplay) note = `슬로우플레이: 승률 ${(equity * 100).toFixed(0)}%로 강하지만 ${chosen.label}로 약하게 보임`;
    else if (call > 0)
      note = `승률 ${(equity * 100).toFixed(0)}% ${equity >= odds ? '≥' : '<'} 팟 오즈 ${(odds * 100).toFixed(0)}% → ${equity >= odds ? '콜 이상이 이득' : '콜은 손해'}, 선택: ${chosen.label}`;
    else note = `베팅할 것이 없음. 승률 ${(equity * 100).toFixed(0)}% → ${chosen.label}`;

    return {
      action: chosen.action,
      rationale: {
        difficulty,
        street: view.street,
        equity,
        rawEquity: raw,
        samples: P.samples,
        opponentModel: rangeTop !== null ? 'range' : 'random',
        rangeTop,
        potOdds: odds,
        callAmount: call,
        pot,
        foldTendency: foldTendency(),
        candidates,
        chosen: chosen.label,
        flags,
        note,
      },
    };
  }

  function observe(log: readonly LoggedAction[], aiSeat: Seat): void {
    let facing = false;
    for (const a of log) {
      if (a.seat === aiSeat) {
        if (a.kind === 'bet' || a.kind === 'raise') facing = true;
        continue;
      }
      opp.actions++;
      if (a.kind === 'bet' || a.kind === 'raise') opp.aggressive++;
      if (facing) {
        opp.facedBet++;
        if (a.kind === 'fold') opp.foldedToBet++;
        facing = false;
      }
    }
  }

  return { difficulty, decide, observe };
}

/** 4단계 임시 봇과 같은 인터페이스의 "항상 콜" 상대 (대전 실험 기준선) */
export function callingStationPlayer(): AIPlayer {
  return {
    difficulty: 'easy',
    decide(view) {
      const legal = view.legal!;
      const action: Action = legal.canCheck ? { type: 'check' } : { type: 'call' };
      return {
        action,
        rationale: {
          difficulty: 'easy', street: view.street, equity: 0, rawEquity: 0, samples: 0, opponentModel: 'random', rangeTop: null,
          potOdds: potOdds(view.pot + view.bets[0] + view.bets[1], legal.callAmount), callAmount: legal.callAmount,
          pot: view.pot + view.bets[0] + view.bets[1], foldTendency: 0, candidates: [], chosen: action.type, flags: { bluff: false, slowplay: false },
          note: '항상 체크/콜',
        },
      };
    },
    observe() {},
  };
}
