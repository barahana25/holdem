import { describe, expect, it } from 'vitest';
import { applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, startHand } from '../../src/engine/game';
import { applyStep, expandEvents, initialVisual, type VisualState, type VisualStep } from '../../src/ui/director/visual';
import { type SoundName, soundsForStep } from '../../src/ui/sound/sounds';

/** 한 핸드를 끝까지(콜·체크만) 진행해 (단계, 전, 후) 목록을 만든다 */
function walk(seed: string): { step: VisualStep; prev: VisualState; next: VisualState }[] {
  let m = createMatch(DEFAULT_CONFIG, seed, { firstDealer: 0 });
  const events: GameEvent[] = [];
  let r = startHand(m);
  m = r.state;
  events.push(...r.events);
  while (!m.hand!.result) {
    const s = m.hand!.toAct!;
    const h = m.hand!;
    const a = h.bets[s] < Math.max(h.bets[0], h.bets[1]) ? { type: 'call' as const } : { type: 'check' as const };
    const step = applyAction(m, s, a);
    m = step.state;
    events.push(...step.events);
  }
  const steps: VisualStep[] = [{ kind: 'shuffle' }, ...expandEvents(events, { revealOpponent: false })];
  const out: ReturnType<typeof walk> = [];
  let v = initialVisual([50_000, 50_000]);
  for (const step of steps) {
    const next = applyStep(v, step);
    out.push({ step, prev: v, next });
    v = next;
  }
  return out;
}

describe('효과음 매핑', () => {
  const trail = walk('snd-1');
  const all = trail.flatMap((t) => soundsForStep(t.step, t.prev, t.next));

  it('셔플·딜·뒤집기·칩·쇼다운·결과 소리가 한 핸드에 모두 나온다', () => {
    const expectKinds: SoundName[] = ['shuffle', 'deal', 'flip', 'chip', 'collect', 'award'];
    for (const k of expectKinds) expect(all, k).toContain(k);
    expect(all.filter((s) => s === 'deal')).toHaveLength(4);
    expect(all.some((s) => s === 'win' || s === 'lose' || s === 'split')).toBe(true);
  });

  it('행동별 소리: 폴드 swish, 체크 knock, 올인 allin', () => {
    const base = trail[0]!.next;
    const act = (kind: 'fold' | 'check' | 'call' | 'raise' | 'bet', allIn = false, amount = 100): VisualStep => ({
      kind: 'engine',
      event: { t: 'action', seat: 0, street: 'flop', kind, amount, to: amount, allIn, potAfter: 1000 },
    });
    // 효과음 + 행동 음성 (D-046)
    expect(soundsForStep(act('fold', false, 0), base, base)).toEqual(['swish', 'sayFold']);
    expect(soundsForStep(act('check', false, 0), base, base)).toEqual(['check', 'sayCheck']);
    expect(soundsForStep(act('call'), base, base)).toEqual(['chip', 'sayCall']);
    expect(soundsForStep(act('raise', true, 5000), base, base)).toEqual(['allin', 'sayAllin']);
    expect(soundsForStep(act('raise'), base, base)).toEqual(['chip', 'sayRaise']);
  });

  it('블라인드 레벨이 오르는 핸드 시작에만 levelUp', () => {
    const start = (level: number, handNo: number): VisualStep => ({
      kind: 'engine',
      event: { t: 'handStart', handNo, dealer: 0, sb: 250, bb: 500, level, stacks: [1, 1] },
    });
    const prev = { ...initialVisual(), handNo: 10, level: 0 };
    expect(soundsForStep(start(1, 11), prev, prev)).toEqual(['levelUp']);
    expect(soundsForStep(start(0, 11), prev, prev)).toEqual([]);
    expect(soundsForStep(start(1, 1), initialVisual(), prev)).toEqual([]);
  });

  it('빈 테이블의 정리(cleanup)는 소리가 없다', () => {
    const empty = initialVisual();
    expect(soundsForStep({ kind: 'cleanup' }, empty, empty)).toEqual([]);
    expect(soundsForStep({ kind: 'cleanup' }, trail.at(-1)!.next, empty)).toEqual(['swish']);
  });
});
