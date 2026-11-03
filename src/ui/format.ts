import { type Card, RANK_CHARS, rankLabel, rankOf, suitOf } from '../engine/cards';
import { describeScore, evaluate, handName } from '../engine/evaluator';
import type { LoggedAction, Street } from '../engine/game';

export const STREET_NAME: Record<Street, string> = {
  preflop: '프리플랍',
  flop: '플랍',
  turn: '턴',
  river: '리버',
  showdown: '쇼다운',
};

export const won = (n: number) => n.toLocaleString('ko-KR');
export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

/** 지금 가진 카드로 만든 족보 (보드 3장 이상이면 판별기, 프리플랍은 페어/하이카드) */
export function currentHandLabel(hole: Card[], board: Card[]): { name: string; detail: string } | null {
  if (hole.length < 2) return null;
  if (board.length >= 3) {
    const s = evaluate([...hole, ...board]);
    return { name: handName(s), detail: describeScore(s) };
  }
  const [a, b] = [rankOf(hole[0]!), rankOf(hole[1]!)];
  const suited = suitOf(hole[0]!) === suitOf(hole[1]!);
  if (a === b) return { name: '원페어', detail: `포켓 페어 ${rankLabel(a)}` };
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return {
    name: '하이카드',
    detail: `${RANK_CHARS[hi]}${RANK_CHARS[lo]}${suited ? ' 수티드' : ' 오프수트'}`,
  };
}

const KIND: Record<LoggedAction['kind'], string> = { fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈' };

export function actionText(a: LoggedAction): string {
  if (a.kind === 'fold' || a.kind === 'check') return KIND[a.kind];
  if (a.kind === 'call') return `콜 ${won(a.amount)}${a.allIn ? ' (올인)' : ''}`;
  return `${KIND[a.kind]} ${won(a.to)}${a.allIn ? ' (올인)' : ''}`;
}
