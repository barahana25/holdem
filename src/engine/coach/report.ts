import type { Street } from '../game';
import type { CoachReport, DecisionReview, HandReview, MistakeTag, StreetStat, TagStat, Verdict, Weakness } from './types';

// 여러 핸드의 평가를 모아 약점 리포트를 만든다 (순수 함수, 화면·저장과 무관)

export const TAG_INFO: Record<MistakeTag, { title: string; advice: string }> = {
  'loose-call': {
    title: '손해 콜',
    advice:
      '콜하려면 승률이 팟 오즈(콜 금액 ÷ (팟 + 콜 금액)) 이상이어야 합니다. 승률 패널의 숫자를 팟 오즈와 비교하는 습관을 들이세요. 턴·리버처럼 남은 카드가 적을 때는 "다음에 좋아질 가능성"도 줄어듭니다.',
  },
  'tight-fold': {
    title: '과한 폴드',
    advice:
      '상대 베팅이 팟에 비해 작으면 낮은 승률로도 콜이 이득입니다. 특히 ½팟 이하 베팅은 승률 25~33%만 있으면 콜할 수 있습니다. 블라인드를 이미 낸 뒤의 프리플랍 콜도 팟 오즈가 좋은 편입니다.',
  },
  passive: {
    title: '소극적 플레이',
    advice:
      '승률 70%가 넘는 강한 패는 베팅으로 가치를 뽑아내야 합니다. 체크·콜만 하면 상대가 공짜 카드를 받고, 팟도 커지지 않습니다. 슬로우플레이는 상대가 공격적일 때 가끔만 쓰세요.',
  },
  aggressive: {
    title: '무리한 공격',
    advice:
      '약한 패로 베팅·레이즈하면 상대가 콜할 때 손실이 큽니다. 블러핑은 상대가 약함을 보였고(체크), 보드가 내 레인지에 유리할 때 가끔만. 리레이즈·올인은 상위 15% 핸드나 SPR이 낮을 때로 제한하세요.',
  },
  sizing: {
    title: '베팅 크기',
    advice:
      '베팅 크기는 팟 대비 ½~¾을 기준으로 삼으세요. 너무 작으면 상대가 싸게 콜하고, 올인처럼 너무 크면 약한 패는 모두 접고 강한 패만 콜해 기대값이 줄어듭니다.',
  },
};

const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];
const VERDICTS: Verdict[] = ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];

export function buildCoachReport(reviews: readonly HandReview[]): CoachReport {
  const sorted = [...reviews].sort((a, b) => a.startedAt - b.startedAt || a.handNo - b.handNo);
  const all: { handId: string; handNo: number; decision: DecisionReview }[] = [];
  for (const r of sorted) for (const d of r.decisions) all.push({ handId: r.handId, handNo: r.handNo, decision: d });

  const totalLossBB = all.reduce((s, x) => s + x.decision.lossBB, 0);
  const scored = sorted.filter((r) => r.score !== null);

  const verdictCounts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const x of all) verdictCounts[x.decision.verdict]++;

  const tagMap = new Map<MistakeTag, TagStat>();
  for (const x of all) {
    const t = x.decision.tag;
    if (!t) continue;
    const s = tagMap.get(t) ?? { tag: t, count: 0, lossBB: 0, share: 0 };
    s.count++;
    s.lossBB += x.decision.lossBB;
    tagMap.set(t, s);
  }
  const byTag = [...tagMap.values()]
    .map((s) => ({ ...s, share: totalLossBB > 0 ? s.lossBB / totalLossBB : 0 }))
    .sort((a, b) => b.lossBB - a.lossBB);

  const byStreet: StreetStat[] = STREETS.map((street) => {
    const xs = all.filter((x) => x.decision.street === street);
    const loss = xs.reduce((s, x) => s + x.decision.lossBB, 0);
    return { street, decisions: xs.length, lossBB: loss, avgLossBB: xs.length ? loss / xs.length : 0, mistakes: xs.filter((x) => x.decision.severity >= 1).length };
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
  if (facing.length >= 5 && facingOk / facing.length >= 0.8) strengths.push(`상대 베팅을 받았을 때 ${Math.round((facingOk / facing.length) * 100)}%를 팟 오즈에 맞게 결정했습니다.`);
  const brilliant = all.filter((x) => x.decision.verdict === 'brilliant').length;
  if (brilliant >= 1) strengths.push(`탁월한 결정이 ${brilliant}번 있습니다 (레인지를 읽은 폴드·히어로 콜·+EV 블러핑·얇은 밸류 베팅).`);
  const goodBets = all.filter((x) => x.decision.isBest && x.decision.equity >= 0.7 && (x.decision.taken.kind === 'bet' || x.decision.taken.kind === 'raise')).length;
  if (goodBets >= 3) strengths.push(`강한 패로 가치를 뽑아낸 베팅이 ${goodBets}번 있습니다.`);
  const goodFolds = all.filter((x) => x.decision.isBest && x.decision.equity < 0.3 && x.decision.taken.kind === 'fold').length;
  if (goodFolds >= 3) strengths.push(`낮은 승률에서 깔끔하게 접은 폴드가 ${goodFolds}번 있습니다.`);
  for (const t of Object.keys(TAG_INFO) as MistakeTag[]) {
    if (all.length >= 20 && !tagMap.has(t)) strengths.push(`'${TAG_INFO[t].title}' 유형의 실수가 없습니다.`);
  }

  return {
    handsReviewed: reviews.length,
    handsScored: scored.length,
    decisions: all.length,
    avgScore: scored.length ? scored.reduce((s, r) => s + r.score!, 0) / scored.length : null,
    avgAccuracy: all.length ? all.reduce((s, x) => s + x.decision.accuracy, 0) / all.length : null,
    totalLossBB,
    lossPer100: scored.length ? (totalLossBB / scored.length) * 100 : null,
    verdictCounts,
    byTag,
    byStreet,
    scoreSeries,
    worstDecisions,
    weaknesses,
    strengths: strengths.slice(0, 3),
  };
}
