import type { Street } from '../game';
import type { CoachReport, DecisionReview, HandReview, MistakeTag, StreetStat, TagStat, Verdict, Weakness } from './types';

// 여러 핸드의 평가를 모아 약점 리포트를 만든다 (순수 함수, 화면·저장과 무관)

export const TAG_INFO: Record<MistakeTag, { title: string; advice: string }> = {
  'loose-call': {
    title: '손해 콜',
    advice: '콜 전에 확인: 승률 ≥ 팟 오즈(콜 ÷ (팟+콜))',
  },
  'tight-fold': {
    title: '과한 폴드',
    advice: '작은 베팅(½팟 이하)은 승률 25~33%면 콜',
  },
  passive: {
    title: '소극적 플레이',
    advice: '승률 70%+ → 베팅으로 가치 뽑기',
  },
  aggressive: {
    title: '무리한 공격',
    advice: '약한 패 공격 자제 · 블러핑은 상대 체크 뒤 가끔 · 리레이즈는 상위 15%',
  },
  sizing: {
    title: '베팅 크기',
    advice: '기본 ½~¾팟 · 올인은 SPR ≤ 4일 때만',
  },
};

const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];
const VERDICTS: Verdict[] = ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];

export function buildCoachReport(reviews: readonly HandReview[]): CoachReport {
  const sorted = [...reviews].sort((a, b) => a.startedAt - b.startedAt || a.handNo - b.handNo);
  const all: { handId: string; handNo: number; decision: DecisionReview }[] = [];
  for (const r of sorted) for (const d of r.decisions) all.push({ handId: r.handId, handNo: r.handNo, decision: d });

  const totalLossBB = all.reduce((s, x) => s + x.decision.lossBB, 0);
  const totalLoss = all.reduce((s, x) => s + x.decision.loss, 0);
  const scored = sorted.filter((r) => r.score !== null);

  const verdictCounts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const x of all) verdictCounts[x.decision.verdict]++;

  const tagMap = new Map<MistakeTag, TagStat>();
  for (const x of all) {
    const t = x.decision.tag;
    if (!t) continue;
    const s = tagMap.get(t) ?? { tag: t, count: 0, lossBB: 0, loss: 0, share: 0 };
    s.count++;
    s.lossBB += x.decision.lossBB;
    s.loss += x.decision.loss;
    tagMap.set(t, s);
  }
  const byTag = [...tagMap.values()]
    .map((s) => ({ ...s, share: totalLossBB > 0 ? s.lossBB / totalLossBB : 0 }))
    .sort((a, b) => b.lossBB - a.lossBB);

  const byStreet: StreetStat[] = STREETS.map((street) => {
    const xs = all.filter((x) => x.decision.street === street);
    const loss = xs.reduce((s, x) => s + x.decision.lossBB, 0);
    const chips = xs.reduce((s, x) => s + x.decision.loss, 0);
    return { street, decisions: xs.length, lossBB: loss, avgLossBB: xs.length ? loss / xs.length : 0, loss: chips, avgLoss: xs.length ? chips / xs.length : 0, mistakes: xs.filter((x) => x.decision.severity >= 1).length };
  });

  const scoreSeries: CoachReport['scoreSeries'] = [];
  const window: number[] = [];
  for (const r of scored) {
    window.push(r.score!);
    if (window.length > 10) window.shift();
    scoreSeries.push({ handId: r.handId, handNo: r.handNo, startedAt: r.startedAt, score: r.score!, rolling: window.reduce((a, b) => a + b, 0) / window.length });
  }

  const worstDecisions = [...all]
    .sort((a, b) => b.decision.severity - a.decision.severity)
    .slice(0, 5)
    .filter((x) => x.decision.severity >= 0.25);

  const weaknesses: Weakness[] = byTag.slice(0, 3).map((s) => ({
    ...s,
    ...TAG_INFO[s.tag],
    examples: all
      .filter((x) => x.decision.tag === s.tag)
      .sort((a, b) => b.decision.severity - a.decision.severity)
      .slice(0, 3),
  }));

  const strengths: string[] = [];
  const facing = all.filter((x) => x.decision.callAmount > 0);
  const facingOk = facing.filter((x) => x.decision.severity < 0.25).length;
  if (facing.length >= 5 && facingOk / facing.length >= 0.8) strengths.push(`📥 베팅 대응 ${Math.round((facingOk / facing.length) * 100)}% 정확`);
  const brilliant = all.filter((x) => x.decision.verdict === 'brilliant').length;
  if (brilliant >= 1) strengths.push(`💎 탁월 ${brilliant}번`);
  const goodBets = all.filter((x) => x.decision.isBest && x.decision.equity >= 0.7 && (x.decision.taken.kind === 'bet' || x.decision.taken.kind === 'raise')).length;
  if (goodBets >= 3) strengths.push(`💪 강한 패 밸류 베팅 ${goodBets}번`);
  const goodFolds = all.filter((x) => x.decision.isBest && x.decision.equity < 0.3 && x.decision.taken.kind === 'fold').length;
  if (goodFolds >= 3) strengths.push(`🧹 깔끔한 폴드 ${goodFolds}번`);
  for (const t of Object.keys(TAG_INFO) as MistakeTag[]) {
    if (all.length >= 20 && !tagMap.has(t)) strengths.push(`✅ ${TAG_INFO[t].title} 없음`);
  }

  return {
    handsReviewed: reviews.length,
    handsScored: scored.length,
    decisions: all.length,
    avgScore: scored.length ? scored.reduce((s, r) => s + r.score!, 0) / scored.length : null,
    avgAccuracy: all.length ? all.reduce((s, x) => s + x.decision.accuracy, 0) / all.length : null,
    totalLossBB,
    lossPer100: scored.length ? (totalLossBB / scored.length) * 100 : null,
    totalLoss,
    lossPer100Chips: scored.length ? (totalLoss / scored.length) * 100 : null,
    verdictCounts,
    byTag,
    byStreet,
    scoreSeries,
    worstDecisions,
    weaknesses,
    strengths: strengths.slice(0, 3),
  };
}
