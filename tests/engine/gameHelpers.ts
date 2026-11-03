import { type Card, parseCards } from '../../src/engine/cards';
import { fullDeck } from '../../src/engine/deck';
import type { Action, LegalActions } from '../../src/engine/game';
import type { Rng } from '../../src/engine/rng';

/**
 * 원하는 카드가 나오도록 덱을 쌓는다
 * 배분 순서: BB 1장, SB 1장, BB 1장, SB 1장, 번, 플랍 3장, 번, 턴, 번, 리버
 */
export function stackDeck(bbHole: string, sbHole: string, board = ''): Card[] {
  const [b1, b2] = parseCards(bbHole);
  const [s1, s2] = parseCards(sbHole);
  const bd = parseCards(board);
  const fixed = [b1!, s1!, b2!, s2!, ...bd];
  const filler = fullDeck().filter((c) => !fixed.includes(c));
  const take = () => filler.shift()!;
  const deck = [b1!, s1!, b2!, s2!];
  // 보드가 지정되지 않은 자리는 남은 카드로 채운다
  deck.push(take(), bd[0] ?? take(), bd[1] ?? take(), bd[2] ?? take());
  deck.push(take(), bd[3] ?? take());
  deck.push(take(), bd[4] ?? take());
  return [...deck, ...filler];
}

/** 합법 행동 중 무작위로 고르는 봇 (레이즈 금액도 무작위) */
export function randomAction(legal: LegalActions, rng: Rng): Action {
  const options: Action[] = [];
  if (legal.canFold) options.push({ type: 'fold' });
  if (legal.canCheck) options.push({ type: 'check' }, { type: 'check' });
  if (legal.canCall) options.push({ type: 'call' }, { type: 'call' });
  if (legal.canRaise) {
    const lo = legal.minRaiseTo!;
    const hi = legal.maxRaiseTo!;
    options.push({ type: 'raise', to: lo }, { type: 'raise', to: lo + rng.int(hi - lo + 1) });
  }
  if (legal.canAllIn && rng.next() < 0.3) options.push({ type: 'allin' });
  return options[rng.int(options.length)]!;
}
