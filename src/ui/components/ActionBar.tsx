import { useEffect, useMemo } from 'react';
import { DIFFICULTY } from '../../engine/ai';
import { getLegalActions } from '../../engine/game';
import { ensureCfrStrategy, useCfrStrategy } from '../../services/cfrStrategy';
import { useGame } from '../../store/gameStore';
import { type Difficulty, useSettings } from '../../store/settingsStore';
import { useHotkeys } from '../hooks/useHotkeys';
import { BetControls } from './BetControls';

// 컴퓨터 대전(1대1)의 행동 바. 시작 전에는 대전 설정(난이도·실시간 승률·AI 코치)을 고른다.

/** 대전 시작 전 설정: 승률·코치는 대전 중 화면에 보일지 결정 (꺼도 기록은 남아 코치 탭에서 분석 가능) */
function MatchSetup({ onStart }: { onStart: () => void }) {
  const s = useSettings();
  // 최강(D-058)은 학습한 전략표를 먼저 받아야 한다 — 받는 동안 시작을 막는다
  const strategy = useCfrStrategy((x) => x.status);
  useEffect(() => {
    if (s.difficulty === 'master') void ensureCfrStrategy();
  }, [s.difficulty]);
  const waiting = s.difficulty === 'master' && strategy !== 'ready' && strategy !== 'error';
  return (
    <div className="action-bar center setup">
      <div className="setup-row">
        <span className="setup-label">난이도</span>
        <div className="segmented" role="radiogroup">
          {(['easy', 'normal', 'hard', 'master'] as Difficulty[]).map((d) => (
            <button key={d} role="radio" aria-checked={s.difficulty === d} className={s.difficulty === d ? 'on' : ''} onClick={() => s.update({ difficulty: d })}>
              {DIFFICULTY[d].label}
            </button>
          ))}
        </div>
      </div>
      <div className="setup-row">
        <label className="check">
          <input type="checkbox" checked={s.showEquity} onChange={(e) => s.update({ showEquity: e.target.checked })} /> 📈 실시간 승률
        </label>
        <label className="check">
          <input type="checkbox" checked={s.showCoach} onChange={(e) => s.update({ showCoach: e.target.checked })} /> 🧠 AI 코치
        </label>
      </div>
      {s.difficulty === 'master' && strategy === 'error' && <div className="small neg">학습 전략을 받지 못해 어려움과 같은 계산으로 둡니다</div>}
      <button className="btn primary big" onClick={onStart} disabled={waiting}>
        {waiting ? '학습 전략 불러오는 중…' : '게임 시작'} <kbd>Space</kbd>
      </button>
    </div>
  );
}

/** active: 테이블 탭이 보일 때만 단축키를 받는다 */
export function ActionBar({ active }: { active: boolean }) {
  const match = useGame((s) => s.match);
  const phase = useGame((s) => s.phase);
  const act = useGame((s) => s.act);
  const nextHand = useGame((s) => s.nextHand);
  const newMatch = useGame((s) => s.newMatch);
  // 최강 전략표를 받는 동안은 Space로도 시작하지 않는다 (시작 버튼과 같은 조건)
  const difficulty = useSettings((s) => s.difficulty);
  const strategy = useCfrStrategy((x) => x.status);
  const loadingMaster = difficulty === 'master' && strategy !== 'ready' && strategy !== 'error';

  const hand = match?.hand && !match.hand.result ? match.hand : null;
  const legal = phase === 'human' && hand ? getLegalActions(hand) : null;
  const situation = useMemo(
    () => (hand ? { myBet: hand.bets[0], maxBet: Math.max(hand.bets[0], hand.bets[1]), potTotal: hand.pot + hand.bets[0] + hand.bets[1], bb: hand.bb, street: hand.street, key: hand.log.length, coverTo: hand.bets[1] + hand.stacks[1] } : null),
    [hand],
  );

  const space = () => (phase === 'handOver' ? nextHand() : (phase === 'matchOver' || phase === 'idle') && !loadingMaster ? newMatch() : undefined);
  // 행동 버튼이 없는 화면(시작 전·핸드 사이)에서도 Space가 동작하도록
  useHotkeys({ ' ': space }, active && phase !== 'human' && phase !== 'ai' && phase !== 'animating');

  if (phase === 'idle') return <MatchSetup onStart={() => newMatch()} />;
  if (phase === 'matchOver' || phase === 'handOver') {
    return (
      <div className="action-bar center">
        <button className="btn primary big" onClick={() => (phase === 'handOver' ? nextHand() : newMatch())}>
          {phase === 'handOver' ? '다음 핸드' : '새 게임'} <kbd>Space</kbd>
        </button>
      </div>
    );
  }
  return <BetControls legal={legal} situation={situation} onAct={act} active={active} waitingText={phase === 'ai' ? '컴퓨터가 생각 중…' : '진행 중…'} />;
}
