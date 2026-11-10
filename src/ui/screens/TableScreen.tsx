import { DIFFICULTY } from '../../engine/ai';
import { blindsFor } from '../../engine/game';
import { useSettings } from '../../store/settingsStore';
import { useGame } from '../../store/gameStore';
import { ActionBar } from '../components/ActionBar';
import { AIDebugPanel } from '../components/AIDebugPanel';
import { CoachPanel } from '../components/CoachPanel';
import { EquityPanel } from '../components/EquityPanel';
import { HandRankChart } from '../components/HandRankChart';
import { Table } from '../components/Table';
import { currentHandLabel, won } from '../format';
import { unlockAudio } from '../sound/player';
import { useEffect, useMemo } from 'react';

function DebugToggle() {
  const show = useSettings((s) => s.showAiDebug);
  const update = useSettings((s) => s.update);
  return (
    <button className={`chip-btn${show ? ' on' : ''}`} onClick={() => update({ showAiDebug: !show })} title="AI가 결정을 내린 근거와 AI 패 보기">
      AI 판단 근거 {show ? '켜짐' : '꺼짐'}
    </button>
  );
}

function MatchInfo() {
  const match = useGame((s) => s.match);
  const v = useGame((s) => s.visual);
  const difficulty = useSettings((s) => s.difficulty);
  if (!match || v.handNo === 0)
    return (
      <div className="match-info">
        <span className="muted">1대1 텍사스 홀덤 · 시작 칩 50,000 · 난이도 {DIFFICULTY[difficulty].label}</span>
        <span className="spacer" />
        <DebugToggle />
      </div>
    );
  const per = match.config.handsPerLevel;
  const next = per ? blindsFor(match.config, (Math.floor((v.handNo - 1) / per) + 1) * per + 1) : null;
  const left = per ? per - ((v.handNo - 1) % per) : null;
  return (
    <div className="match-info">
      <span>핸드 #{v.handNo}</span>
      <span>
        블라인드 <b>{won(v.sb)} / {won(v.bb)}</b>
      </span>
      {next && next.bb !== v.bb && left !== null && (
        <span className="muted">
          {left}핸드 후 {won(next.sb)}/{won(next.bb)}
        </span>
      )}
      <span className="spacer" />
      <DebugToggle />
    </div>
  );
}

function MatchOverOverlay() {
  const phase = useGame((s) => s.phase);
  const v = useGame((s) => s.visual);
  const newMatch = useGame((s) => s.newMatch);
  if (phase !== 'matchOver' || v.matchWinner === null) return null;
  const win = v.matchWinner === 0;
  const opp = '컴퓨터';
  return (
    <div className="overlay">
      <div className={`overlay-card ${win ? 'win' : 'lose'}`}>
        <div className="ov-title">{win ? '게임 승리!' : '게임 패배'}</div>
        <div className="ov-sub">
          {win ? `${opp}의 칩을 모두 가져왔습니다` : '칩을 모두 잃었습니다'} · {v.handNo}핸드
        </div>
        <button className="btn primary big" onClick={() => newMatch()}>
          새 게임 <kbd>Space</kbd>
        </button>
      </div>
    </div>
  );
}

export function TableScreen({ active }: { active: boolean }) {
  const visual = useGame((s) => s.visual);
  const myHand = useMemo(() => {
    const hole = visual.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === 0 && c.faceUp).map((c) => c.card);
    return hole.length === 2 ? (currentHandLabel(hole, visual.board)?.name ?? null) : null;
  }, [visual.cards, visual.board]);
  const thinking = useGame((s) => s.thinking);
  const phase = useGame((s) => s.phase);
  const sound = useSettings((s) => s.sound);
  const showEquity = useSettings((s) => s.showEquity);
  const showAiDebug = useSettings((s) => s.showAiDebug);
  // 브라우저는 사용자 입력 전엔 소리를 막는다. 첫 클릭·키 입력에서 AudioContext를 열어 둔다
  useEffect(() => {
    if (!sound) return;
    const open = () => unlockAudio();
    window.addEventListener('pointerdown', open, { once: true });
    window.addEventListener('keydown', open, { once: true });
    return () => {
      window.removeEventListener('pointerdown', open);
      window.removeEventListener('keydown', open);
    };
  }, [sound]);
  return (
    <div className="table-screen">
      <div className="table-col">
        <MatchInfo />
        <div className="table-wrap">
          <Table visual={visual} thinking={thinking} turn={phase === 'human' ? 0 : phase === 'ai' ? 1 : null} revealSeat={showAiDebug ? 1 : null} fit />
          <MatchOverOverlay />
        </div>
        <ActionBar active={active} />
      </div>
      <aside className="side-col">
        {showEquity && <EquityPanel />}
        <CoachPanel />
        <AIDebugPanel />
        <HandRankChart current={myHand} />
      </aside>
    </div>
  );
}
