import type { MatchRecord } from '../records';
import type { StatHand } from './types';

// 일별/주별/월별 집계. 기준은 실행 환경의 로컬 시간대(한국이면 KST).
// 주는 ISO 8601: 월요일 시작, 그 주의 목요일이 속한 해가 주의 연도.

export type PeriodUnit = 'day' | 'week' | 'month';

export interface PeriodBucket {
  key: string;
  label: string;
  /** 버킷 시작 시각 (정렬용) */
  start: number;
  matchWins: number;
  matchLosses: number;
  hands: number;
  handWins: number;
  chipDelta: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO 주차: [연도, 주] */
export function isoWeek(d: Date): [number, number] {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (t.getDay() + 6) % 7; // 월=0 … 일=6
  t.setDate(t.getDate() - day + 3); // 그 주의 목요일
  const year = t.getFullYear();
  const firstThu = new Date(year, 0, 4);
  const firstDay = (firstThu.getDay() + 6) % 7;
  firstThu.setDate(firstThu.getDate() - firstDay + 3);
  const week = 1 + Math.round((t.getTime() - firstThu.getTime()) / (7 * 86_400_000));
  return [year, week];
}

export function bucketOf(ts: number, unit: PeriodUnit): { key: string; label: string; start: number } {
  const d = new Date(ts);
  if (unit === 'day') {
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return { key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, label: `${d.getMonth() + 1}/${d.getDate()}`, start };
  }
  if (unit === 'month') {
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    return { key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: `${d.getFullYear()}.${d.getMonth() + 1}`, start };
  }
  const [y, w] = isoWeek(d);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return { key: `${y}-W${pad(w)}`, label: `${monday.getMonth() + 1}/${monday.getDate()}주`, start: monday.getTime() };
}

export function aggregateByPeriod(hands: readonly StatHand[], matches: readonly MatchRecord[], unit: PeriodUnit): PeriodBucket[] {
  const buckets = new Map<string, PeriodBucket>();
  const get = (ts: number) => {
    const b = bucketOf(ts, unit);
    let x = buckets.get(b.key);
    if (!x) {
      x = { ...b, matchWins: 0, matchLosses: 0, hands: 0, handWins: 0, chipDelta: 0 };
      buckets.set(b.key, x);
    }
    return x;
  };
  for (const h of hands) {
    const b = get(h.startedAt);
    b.hands++;
    if (h.result.winner === 0) b.handWins++;
    b.chipDelta += h.result.playerDelta;
  }
  for (const m of matches) {
    if (m.result !== 'win' && m.result !== 'loss') continue;
    const b = get(m.endedAt ?? m.startedAt);
    if (m.result === 'win') b.matchWins++;
    else b.matchLosses++;
  }
  return [...buckets.values()].sort((a, b) => a.start - b.start);
}
