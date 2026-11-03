import { MonteCarlo } from '../equity';
import { type Action, type LoggedAction, other, type PlayerView, type Seat } from '../game';
import { createRng, deriveSeed, type Rng } from '../rng';
import { DIFFICULTY } from './difficulty';
import { clamp, evCall, evRaise, gaussian, potOdds, sampleIndex, softmax } from './math';
import { equityVsRange, estimateRangeTop, handPercentile } from './range';
import type { AIPlayer, Candidate, Decision, Difficulty } from './types';

// 승률·팟 오즈·기대값 기반 AI (D-013)
//  ① 승률 추정 → ② 후보 행동별 EV → ③ BB 단위 EV를 softmax로 확률화
//  ④ 블러핑·슬로우플레이 확률 반영 → ⑤ AI 전용 난수로 선택

/**
 * 상대 폴드 확률: 상대는 자기가 받는 팟 오즈(콜에 필요한 승률)보다 승률이 낮은 핸드를 접는다.
 * 상대 핸드의 승률이 대략 고르게 퍼져 있다고 보면, 폴드 비율 ≈ 상대 팟 오즈.
 * (처음에는 "베팅이 클수록 더 접는다"는 단순 모델을 썼는데, 큰 올인을 지나치게 좋게 평가해
 *  매치가 몇 핸드 만에 끝났다 → design-decisions D-025)
 */
function foldProb(oppOdds: number, tendency: number): number {
  return clamp(oppOdds * tendency, 0, 0.85);
}

/** 콜을 받으면 상대는 승률 ≥ 팟 오즈인 핸드만 남으므로 내 승률이 떨어진다. 넛(1)은 그대로 */
function equityWhenCalled(e: number, oppOdds: number): number {
  return e ** (1 + 1.5 * oppOdds);
}

interface OpponentStats {
  facedBet: number;
  foldedToBet: number;
  actions: number;
  aggressive: number;
}

export function createAI(difficulty: Difficulty, seed: string): AIPlayer {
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
    const bet = Math.max(view.bets[0], view.bets[1]);
    const call = legal.callAmount;

    const { raw, rangeTop } = estimateEquity(view);
    const equity = clamp(raw + (P.equityNoise ? gaussian(rng) * P.equityNoise : 0), 0, 1);
    // 이번 스트리트에 이미 베팅·레이즈한 상대는 리레이즈에 잘 접지 않는다
    const oppAggrThisStreet = view.log.filter((a) => a.seat === opSeat && a.street === view.street && (a.kind === 'bet' || a.kind === 'raise')).length;
    const kFold = clamp(foldTendency() / 0.4, 0.4, 1.8) * 0.55 ** oppAggrThisStreet;

    // ── 후보 행동과 기대값 ──
    // gated: 리레이즈 문턱에 걸린 후보 (일반 선택에서는 빼고, 블러핑에만 쓸 수 있다)
    const cands: (Omit<Candidate, 'prob'> & { gated?: boolean })[] = [];
    if (legal.canFold) cands.push({ label: '폴드', action: { type: 'fold' }, ev: 0 });
    if (legal.canCheck) cands.push({ label: '체크', action: { type: 'check' }, ev: equity * pot });
    if (legal.canCall) cands.push({ label: `콜 ${call.toLocaleString()}`, action: { type: 'call' }, ev: evCall(equity, pot, call) });

    // 리레이즈 문턱: 이미 레이즈가 나왔으면 강한 핸드로만 다시 올린다.
    // 1단계 EV는 상대가 접을 가능성만으로 리레이즈를 이득으로 보아 3벳·4벳 전쟁이 났다 (D-025)
    const raisesThisStreet = view.log.filter((a) => a.street === view.street && (a.kind === 'bet' || a.kind === 'raise')).length;
    let raiseAllowed = legal.canRaise;
    if (raiseAllowed && view.street === 'preflop' && raisesThisStreet >= 1) {
      const need = P.reraiseTop[raisesThisStreet >= 2 ? 1 : 0];
      raiseAllowed = handPercentile(view.hole[0]!, view.hole[1]!) >= need;
    } else if (raiseAllowed && view.street !== 'preflop' && raisesThisStreet >= 1) {
      raiseAllowed = equity >= P.postflopReraiseEquity;
    }

    if (legal.canRaise) {
      const min = legal.minRaiseTo!;
      const max = legal.maxRaiseTo!;
      const targets = new Set<number>();
      const potAfterCall = pot + (bet - view.bets[me]);
      if (view.street === 'preflop' && bet === bb) {
        for (const x of P.openSizes) targets.add(Math.round(x * bb));
      } else if (view.street === 'preflop') {
        targets.add(bet * 3); // 리레이즈는 3배
      } else {
        for (const f of P.betSizes) targets.add(Math.round(bet + f * potAfterCall));
      }
      // 올인은 남은 스택이 팟에 비해 작거나(SPR ≤ 4) 넛에 가까울 때만 후보로 둔다.
      // 1단계 EV 근사는 깊은 스택의 올인을 과대평가해 게임이 몇 핸드 만에 끝났다 (D-025)
      const spr = Math.min(view.stacks[me], view.stacks[opSeat]) / Math.max(potAfterCall, 1);
      if (P.considerAllIn && (spr <= 4 || (view.street === 'river' && equity > 0.9))) targets.add(max);
      const tos = [...targets].map((t) => clamp(Math.round(t / (bb / 2)) * (bb / 2), min, max));
      for (const to of [...new Set(tos)].sort((a, b) => a - b)) {
        const myAdd = to - view.bets[me];
        // 상대가 콜하려면 더 내야 하는 금액 (상대 스택 이상은 못 낸다)
        const oppCall = Math.min(to - view.bets[opSeat], view.stacks[opSeat]);
        const oppOdds = oppCall / (pot + myAdd + oppCall);
        const f = foldProb(oppOdds, kFold);
        const ev = evRaise({ foldProb: f, equityWhenCalled: equityWhenCalled(equity, oppOdds), pot, myAdd, oppCall });
        const isAllIn = to === max;
        cands.push({
          label: `${isAllIn ? '올인' : legal.isBet ? '베팅' : '레이즈'} ${to.toLocaleString()}`,
          action: isAllIn ? { type: 'allin' } : { type: 'raise', to },
          ev,
          gated: !raiseAllowed,
        });
      }
    }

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
