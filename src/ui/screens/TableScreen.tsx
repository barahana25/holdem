import { DIFFICULTY } from '../../engine/ai';
import { blindsFor } from '../../engine/game';
import { useSettings } from '../../store/settingsStore';
import { useGame } from '../../store/gameStore';
import { ActionBar } from '../components/ActionBar';
import { ActionLog } from '../components/ActionLog';
import { AIDebugPanel } from '../components/AIDebugPanel';
import { CoachPanel } from '../components/CoachPanel';
import { EquityPanel } from '../components/EquityPanel';
import { Table } from '../components/Table';
import { won } from '../format';
import { unlockAudio } from '../sound/player';
import { useEffect } from 'react';

function DebugToggle() {
  const show = useSettings((s) => s.showAiDebug);
  const update = useSettings((s) => s.update);
  return (
    <button className={`chip-btn${show ? ' on' : ''}`} onClick={() => update({ showAiDebug: !show })} title="AI가 결정을 내린 근거 보기">
      AI 디버그 {show ? '켜짐' : '꺼짐'}
    </button>
  );
}

function MatchInfo() {
  const match = useGame((s) => s.match);
  const v = useGame((s) => s.visual);
  const online = useGame((s) => s.online);
  const difficulty = useSettings((s) => s.difficulty);
  if (online) {
    return (
      <div className="match-info">
        <span>🌐 {online.opponent ? `vs ${online.opponent}` : '온라인'}</span>
        {v.handNo > 0 && <span>핸드 #{v.handNo}</span>}
        {v.handNo > 0 && (
          <span>
            블라인드 <b>{won(v.sb)} / {won(v.bb)}</b>
          </span>
        )}
        <span className="muted">방 {online.roomId}</span>
        <span className="spacer" />
      </div>
    );
  }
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
  const nextHand = useGame((s) => s.nextHand);
  const online = useGame((s) => s.online);
  if (phase !== 'matchOver' || v.matchWinner === null) return null;
  const win = v.matchWinner === 0;
  const opp = online ? online.opponent || '상대' : '컴퓨터';
  return (
    <div className="overlay">
      <div className={`overlay-card ${win ? 'win' : 'lose'}`}>
        <div className="ov-title">{win ? '게임 승리!' : '게임 패배'}</div>
        <div className="ov-sub">
          {win ? `${opp}의 칩을 모두 가져왔습니다` : '칩을 모두 잃었습니다'} · {v.handNo}핸드
        </div>
        {online ? (
          <button className="btn primary big" disabled={online.ready[0]} onClick={nextHand}>
            {online.ready[0] ? '상대 기다리는 중…' : '재대결'} <kbd>Space</kbd>
          </button>
        ) : (
          <button className="btn primary big" onClick={() => newMatch()}>
            새 게임 <kbd>Space</kbd>
          </button>
        )}
      </div>
    </div>
  );
}

export function TableScreen({ active }: { active: boolean }) {
  const visual = useGame((s) => s.visual);
  const thinking = useGame((s) => s.thinking);
  const phase = useGame((s) => s.phase);
  const online = useGame((s) => s.online);
  const sound = useSettings((s) => s.sound);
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
          <Table visual={visual} thinking={thinking} turn={phase === 'human' ? 0 : phase === 'ai' ? 1 : null} oppName={online ? online.opponent || '상대' : undefined} />
          <MatchOverOverlay />
        </div>
        <ActionBar active={active} />
      </div>
      <aside className="side-col">
        <EquityPanel />
        <CoachPanel />
        {!online && <AIDebugPanel />}
        <ActionLog log={visual.log} oppLabel={online ? (online.opponent || '상대').slice(0, 4) : 'AI'} />
      </aside>
    </div>
  );
}
