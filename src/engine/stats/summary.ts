import type { MatchRecord } from '../records';
import type { StatHand } from './types';

// 누적 전적 (architecture.md 4.6). 입력은 기록 배열, 출력은 화면용 숫자.

export interface Summary {
  matches: { finished: number; wins: number; losses: number; winRate: number; abandoned: number };
  hands: { total: number; won: number; lost: number; split: number; winRate: number };
  chips: { net: number; won: number; lost: number; perHand: number; biggestWin: number; biggestLoss: number };
  showdown: { count: number; won: number; winRate: number };
  folds: { total: number; preflop: number; rate: number; preflopRate: number };
  /** 사람이 자발적으로 칩을 넣은 핸드 비율 (블라인드 제외) */
  vpip: number;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

export function summarize(hands: readonly StatHand[], matches: readonly MatchRecord[]): Summary {
  const finished = matches.filter((m) => m.result === 'win' || m.result === 'loss');
  const wins = finished.filter((m) => m.result === 'win').length;

  let won = 0, lost = 0, split = 0, net = 0, chipsWon = 0, chipsLost = 0, best = 0, worst = 0;
  let sdCount = 0, sdWon = 0, folds = 0, preflopFolds = 0, vpip = 0;
  for (const h of hands) {
    const r = h.result;
    if (r.winner === 'split') split++;
    else if (r.winner === 0) won++;
    else lost++;
    net += r.playerDelta;
    if (r.playerDelta > 0) chipsWon += r.playerDelta;
    else chipsLost -= r.playerDelta;
    best = Math.max(best, r.playerDelta);
    worst = Math.min(worst, r.playerDelta);
    if (r.showdown) {
      sdCount++;
      sdWon += r.winner === 'split' ? 0.5 : r.winner === 0 ? 1 : 0;
    }
    if (r.humanFoldStreet) {
      folds++;
      if (r.humanFoldStreet === 'preflop') preflopFolds++;
    }
    if (h.actions.some((a) => a.seat === 0 && a.street === 'preflop' && (a.kind === 'call' || a.kind === 'raise' || a.kind === 'bet'))) vpip++;
  }
  const n = hands.length;
  return {
    matches: {
      finished: finished.length,
      wins,
      losses: finished.length - wins,
      winRate: ratio(wins, finished.length),
      abandoned: matches.filter((m) => m.result === 'abandoned' || m.result === 'in-progress').length,
    },
    hands: { total: n, won, lost, split, winRate: ratio(won + split / 2, n) },
    chips: { net, won: chipsWon, lost: chipsLost, perHand: ratio(net, n), biggestWin: best, biggestLoss: worst },
    showdown: { count: sdCount, won: sdWon, winRate: ratio(sdWon, sdCount) },
    folds: { total: folds, preflop: preflopFolds, rate: ratio(folds, n), preflopRate: ratio(preflopFolds, n) },
    vpip: ratio(vpip, n),
  };
}
