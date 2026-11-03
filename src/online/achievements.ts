import { Category, categoryOf, evaluate, isRoyal } from '../engine/evaluator';
import type { MHandState } from '../engine/multi';

// 업적 (D-040). 목록은 화면과 서버가 같이 쓰고, 판정은 서버가 핸드·매치가 끝날 때 한다 (순수 함수).

export interface AchievementDef {
  key: string;
  icon: string;
  title: string;
  desc: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { key: 'first_pot', icon: '🪙', title: '첫 팟', desc: '온라인에서 처음으로 팟을 가져가기' },
  { key: 'first_win', icon: '🏆', title: '첫 우승', desc: '온라인 게임에서 마지막까지 살아남기' },
  { key: 'comeback', icon: '🔥', title: '역전승', desc: '칩이 시작의 20% 아래로 떨어졌다가 우승하기' },
  { key: 'allin_win', icon: '💥', title: '올인 승부', desc: '올인하고 쇼다운에서 이기기' },
  { key: 'bluff', icon: '🎭', title: '블러프 성공', desc: '하이카드로 20BB 이상의 팟을 폴드로 가져가기' },
  { key: 'big_pot', icon: '💰', title: '대박 팟', desc: '100BB 이상의 팟을 가져가기' },
  { key: 'quads', icon: '🃏', title: '포카드', desc: '포카드 이상으로 쇼다운에서 이기기' },
  { key: 'royal', icon: '👑', title: '로열 플러시', desc: '로열 스트레이트 플러시로 이기기' },
  { key: 'full_table', icon: '👥', title: '풀 테이블', desc: '10인 테이블에서 게임하기' },
  { key: 'regular', icon: '📅', title: '단골', desc: '온라인 게임 10번 참가하기' },
  { key: 'marathon', icon: '⏱️', title: '마라톤', desc: '온라인에서 100핸드 플레이하기' },
];

export const ACHIEVEMENT_MAP = new Map(ACHIEVEMENTS.map((a) => [a.key, a]));

/** 핸드가 끝났을 때 seat가 새로 얻을 수 있는 업적 (이미 얻었는지는 저장소가 거른다) */
export function handAchievements(h: MHandState, seat: number, totalHands: number): string[] {
  const r = h.result;
  if (!r || !h.inHand[seat]) return [];
  const out: string[] = [];
  const won = (r.won[seat] ?? 0) > 0;
  const mine = r.shown.find((x) => x.seat === seat);
  if (won) {
    out.push('first_pot');
    if (r.pot >= 100 * h.bb) out.push('big_pot');
    if (r.endedBy === 'fold' && r.pot >= 20 * h.bb) {
      // 폴드로 이겼을 때 그 시점 보드 기준으로 하이카드였는가 (보드가 없으면 페어가 아닌 두 장)
      const cards = [...h.hole[seat]!, ...h.board];
      const highCard = h.board.length >= 3 ? categoryOf(evaluate(cards)) === Category.HighCard : h.hole[seat]![0]! >> 2 !== h.hole[seat]![1]! >> 2;
      if (highCard) out.push('bluff');
    }
    if (mine) {
      if (categoryOf(mine.score) >= Category.Quads) out.push('quads');
      if (isRoyal(mine.score)) out.push('royal');
      if (h.log.some((a) => a.seat === seat && a.allIn)) out.push('allin_win');
    }
  }
  if (totalHands >= 100) out.push('marathon');
  return out;
}

/** 매치가 끝났을 때 */
export function matchAchievements(args: { won: boolean; n: number; minStackRatio: number; totalMatches: number }): string[] {
  const out: string[] = [];
  if (args.won) {
    out.push('first_win');
    if (args.minStackRatio < 0.2) out.push('comeback');
  }
  if (args.n >= 10) out.push('full_table');
  if (args.totalMatches >= 10) out.push('regular');
  return out;
}
