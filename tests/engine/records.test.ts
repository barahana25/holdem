import { describe, expect, it } from 'vitest';
import { replayHand, sameOutcome } from '../../src/engine/records';
import { aggregateByPeriod, bucketOf, buildHeatmap, isoWeek, summarize } from '../../src/engine/stats';
import { playRecorded } from './recordHelpers';

describe('핸드 기록', () => {
  const { hands } = playRecorded('rec-1', 30);

  it('카드는 문자열로, 사람 시작핸드 키와 프리플랍 승률이 들어간다', () => {
    const h = hands[0]!;
    expect(h.hole[0]).toHaveLength(2);
    expect(h.hole[0]![0]).toMatch(/^[2-9TJQKA][cdhs]$/);
    expect(h.startingHand).toMatch(/^[2-9TJQKA]{2}[so]?$/);
    expect(h.preflopEquity).toBeGreaterThan(0.25);
    expect(h.preflopEquity).toBeLessThan(0.9);
  });

  it('결정론: 저장된 시드·행동만으로 재실행하면 같은 이벤트가 나온다', () => {
    for (const h of hands) expect(sameOutcome(replayHand(h), h.events)).toBe(true);
  });

  it('기록을 조금만 바꿔도 재실행 결과가 달라진다 (검사가 실제로 동작함)', () => {
    const h = structuredClone(hands.find((x) => x.actions.length > 2)!);
    h.seed = 'tampered';
    expect(sameOutcome(replayHand(h), h.events)).toBe(false);
  });

  it('사람 칩 증감의 합 = 매치 동안의 스택 변화', () => {
    const last = hands.at(-1)!;
    const endStack = last.stacksStart[0] + last.result.playerDelta;
    expect(hands.reduce((s, h) => s + h.result.playerDelta, 0)).toBe(endStack - 50_000);
  });
});

describe('통계', () => {
  const runs = Array.from({ length: 6 }, (_, i) => playRecorded(`stat-${i}`, 400, new Date(2026, 10, 1 + i, 20).getTime()));
  const hands = runs.flatMap((r) => r.hands);
  const matches = runs.map((r) => r.match);

  it('누적 전적: 승패 합, 핸드 승·패·찹 합, 칩 합이 맞다', () => {
    const s = summarize(hands, matches);
    expect(s.matches.wins + s.matches.losses).toBe(s.matches.finished);
    expect(s.hands.won + s.hands.lost + s.hands.split).toBe(hands.length);
    expect(s.chips.won - s.chips.lost).toBe(s.chips.net);
    expect(s.showdown.count).toBe(hands.filter((h) => h.result.showdown).length);
    expect(s.folds.preflop).toBeLessThanOrEqual(s.folds.total);
  });

  it('히트맵: 169칸, 발생 횟수 합 = 핸드 수, 이론 승률은 페어가 높다', () => {
    const grid = buildHeatmap(hands);
    expect(grid.flat()).toHaveLength(169);
    expect(grid.flat().reduce((s, c) => s + c.count, 0)).toBe(hands.length);
    expect(grid.flat().reduce((s, c) => s + c.expectedFreq, 0)).toBeCloseTo(1);
    expect(grid[0]![0]!.key).toBe('AA');
    const aa = buildHeatmap([{ ...hands[0]!, startingHand: 'AA', preflopEquity: 0.85 }])[0]![0]!;
    expect(aa.theoreticalEquity).toBe(0.85);
  });

  it('기간 집계: 날짜별 핸드 수 합과 매치 승패 합이 전체와 같다', () => {
    for (const unit of ['day', 'week', 'month'] as const) {
      const b = aggregateByPeriod(hands, matches, unit);
      expect(b.reduce((s, x) => s + x.hands, 0)).toBe(hands.length);
      expect(b.reduce((s, x) => s + x.matchWins + x.matchLosses, 0)).toBe(matches.filter((m) => m.result === 'win' || m.result === 'loss').length);
      expect(b.map((x) => x.start)).toEqual([...b.map((x) => x.start)].sort((p, q) => p - q));
    }
  });

  it('주 경계: 일요일은 그 주, 월요일부터 새 주 (ISO 8601)', () => {
    const sun = new Date(2026, 10, 8, 23, 59).getTime(); // 2026-11-08 일요일
    const mon = new Date(2026, 10, 9, 0, 0).getTime();
    expect(bucketOf(sun, 'week').key).not.toBe(bucketOf(mon, 'week').key);
    expect(bucketOf(sun, 'week').key).toBe(bucketOf(new Date(2026, 10, 2).getTime(), 'week').key);
    expect(isoWeek(new Date(2026, 0, 1))).toEqual([2026, 1]); // 2026-01-01 목요일 → 1주
    expect(isoWeek(new Date(2027, 0, 1))).toEqual([2026, 53]); // 2027-01-01 금요일 → 전년도 53주
    expect(bucketOf(new Date(2026, 10, 30, 23).getTime(), 'month').key).toBe('2026-11');
    expect(bucketOf(new Date(2026, 11, 1, 0).getTime(), 'month').key).toBe('2026-12');
  });
});
