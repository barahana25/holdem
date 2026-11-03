import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_ROOM_SETTINGS, MAX_PLAYERS, type RoomSettings } from '../../online/protocol';
import { useOnlineEquity } from '../../store/equityStore';
import { useOnline } from '../../store/onlineStore';
import { ActionLog } from '../components/ActionLog';
import { BetControls } from '../components/BetControls';
import { CoachFeedback } from '../components/CoachPanel';
import { EquityPanel } from '../components/EquityPanel';
import { MultiTable } from '../components/MultiTable';
import { won } from '../format';
import { unlockAudio } from '../sound/player';

// 온라인 방 (D-037): 로비(방 만들기·참가) → 대기실(2~10명, 방장이 설정·시작) → 게임

const NAME_KEY = 'holdem-name';
const loadName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

function SettingsToggles({ value, onChange, disabled }: { value: RoomSettings; onChange: (s: RoomSettings) => void; disabled?: boolean }) {
  return (
    <div className="room-settings">
      <label className="check">
        <input type="checkbox" disabled={disabled} checked={value.showEquity} onChange={(e) => onChange({ ...value, showEquity: e.target.checked })} /> 📈 실시간 승률
      </label>
      <label className="check">
        <input type="checkbox" disabled={disabled} checked={value.showCoach} onChange={(e) => onChange({ ...value, showCoach: e.target.checked })} /> 🧠 AI 코치
      </label>
    </div>
  );
}

function Lobby() {
  const create = useOnline((s) => s.create);
  const join = useOnline((s) => s.join);
  const storeError = useOnline((s) => s.error);
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState('');
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_ROOM_SETTINGS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    unlockAudio();
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* 저장 못 해도 진행 */
    }
    try {
      await fn();
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lobby-grid">
      <section className="panel">
        <header className="panel-head">
          <h2>온라인 테이블</h2>
          <span className="tag">2~{MAX_PLAYERS}명</span>
        </header>
        <p className="panel-note">서버가 덱을 쥐고 각자 자기 카드만 받습니다. 쇼다운에서 공개된 카드만 서로 보입니다.</p>
        <label className="field">
          <span>이름</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="닉네임" />
        </label>
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>방 만들기</h2>
        </header>
        <p className="panel-note">방 설정은 모두에게 똑같이 적용됩니다. 꺼도 기록은 남아 코치 탭에서 나중에 분석할 수 있습니다.</p>
        <SettingsToggles value={settings} onChange={setSettings} />
        <button className="btn primary" disabled={busy} onClick={() => void go(() => create(name, settings))}>
          방 만들기
        </button>
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>참가하기</h2>
        </header>
        <div className="lobby-actions">
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={5} placeholder="방 코드" className="code-input" />
          <button className="btn" disabled={busy || code.length < 5} onClick={() => void go(() => join(code, name))}>
            참가
          </button>
        </div>
        {(err ?? storeError) && <p className="neg small">{err ?? storeError}</p>}
        {location.port === '5199' && <p className="muted small">개발 모드: `npm run dev`가 클라이언트(5199)와 서버(5200)를 같이 띄웁니다.</p>}
      </section>
    </div>
  );
}

function WaitingRoom() {
  const room = useOnline((s) => s.room)!;
  const start = useOnline((s) => s.start);
  const setSettings = useOnline((s) => s.setSettings);
  const leave = useOnline((s) => s.leave);
  const error = useOnline((s) => s.error);
  const isHost = room.you === room.host;
  return (
    <div className="lobby-grid">
      <section className="panel">
        <header className="panel-head">
          <h2>{room.status === 'ended' ? '게임 종료' : '대기실'}</h2>
          <button className="chip-btn" onClick={leave}>나가기</button>
        </header>
        <div className="room-code">
          <span className="muted small">방 코드</span>
          <b>{room.roomId}</b>
          <button className="chip-btn" onClick={() => void navigator.clipboard?.writeText(room.roomId)}>복사</button>
        </div>
        <div className="member-list">
          {room.players.map((p, i) => (
            <span key={i} className={`member${i === room.you ? ' me' : ''}`}>
              {i === room.you ? '🙋 ' : '👤 '}
              {p}
              {i === room.host && <span className="host">방장</span>}
            </span>
          ))}
          <span className="member muted">
            {room.players.length} / {MAX_PLAYERS}
          </span>
        </div>
        <SettingsToggles value={room.settings} onChange={setSettings} disabled={!isHost} />
        {isHost ? (
          <button className="btn primary" disabled={room.players.length < 2} onClick={start}>
            {room.status === 'ended' ? '다시 시작' : '게임 시작'} {room.players.length < 2 && '(2명 이상)'}
          </button>
        ) : (
          <p className="muted small">방장이 시작하기를 기다리는 중…</p>
        )}
        {error && <p className="neg small">{error}</p>}
      </section>
    </div>
  );
}

function Game({ active }: { active: boolean }) {
  const s = useOnline();
  const v = s.visual;
  const settings = s.matchSettings ?? DEFAULT_ROOM_SETTINGS;
  const view = s.view;
  const legal = s.phase === 'human' && view?.legal ? view.legal : null;
  const situation = useMemo(
    () => (view ? { myBet: view.bets[0]!, maxBet: Math.max(...view.bets), potTotal: view.pot + view.bets.reduce((a, b) => a + b, 0), bb: view.bb, street: view.street, key: view.log.length } : null),
    [view],
  );
  const opponents = v.inHand.filter((x, i) => x && i !== 0 && !v.folded[i]).length;
  useEffect(() => {
    if (s.notice) {
      const t = setTimeout(() => useOnline.setState({ notice: null }), 4000);
      return () => clearTimeout(t);
    }
  }, [s.notice]);

  const turnName = s.turn ? s.names[s.turn.seat] : null;
  const waiting = s.phase === 'others' ? `${turnName ?? '상대'}의 차례…` : s.phase === 'handOver' ? '곧 다음 핸드가 시작됩니다' : '진행 중…';

  return (
    <div className="online-game">
      <div className="table-col">
        <div className="match-info">
          <span>🌐 {s.names.length}인 테이블</span>
          {v.handNo > 0 && <span>핸드 #{v.handNo}</span>}
          {v.handNo > 0 && (
            <span>
              블라인드 <b>{won(v.sb)} / {won(v.bb)}</b>
            </span>
          )}
          <span className="muted">방 {s.room?.roomId}</span>
          {s.notice && <span className="notice">{s.notice}</span>}
          <span className="spacer" />
          <button className="chip-btn" onClick={s.leave}>나가기</button>
        </div>
        <div className="table-wrap">
          <MultiTable visual={v} names={s.names} turnSeat={s.turn?.seat ?? null} deadline={s.turn?.deadline ?? null} />
          {s.phase === 'matchOver' && v.matchWinner !== null && (
            <div className="overlay">
              <div className={`overlay-card ${v.matchWinner === 0 ? 'win' : 'lose'}`}>
                <div className="ov-title">{v.matchWinner === 0 ? '우승!' : `${s.names[v.matchWinner] ?? '?'} 우승`}</div>
                <div className="ov-sub">{v.handNo}핸드 · 코치 탭에서 내 결정을 복기할 수 있습니다</div>
                <button className="btn primary big" onClick={() => useOnline.setState({ phase: 'waiting' })}>
                  대기실로
                </button>
              </div>
            </div>
          )}
        </div>
        <BetControls legal={legal} situation={situation} onAct={s.act} active={active} waitingText={waiting} />
        {s.error && <p className="neg small">{s.error}</p>}
      </div>
      <aside className="side-col">
        {settings.showEquity && <EquityPanel store={useOnlineEquity} opp={opponents > 1 ? `상대 ${opponents}명` : '상대'} />}
        {settings.showCoach && <CoachFeedback handNo={v.handNo} resting={s.phase === 'handOver' || s.phase === 'matchOver'} idle={v.handNo === 0} />}
        <ActionLog log={v.log} who={(seat) => (seat === 0 ? '나' : (s.names[seat] ?? '?').slice(0, 4))} />
      </aside>
    </div>
  );
}

export function OnlineScreen({ active }: { active: boolean }) {
  const room = useOnline((s) => s.room);
  const phase = useOnline((s) => s.phase);
  if (!room || phase === 'lobby') return <Lobby />;
  // 마지막 핸드 연출이 끝날 때까지는 게임 화면을 유지한다 (서버는 이미 'ended'를 보냈을 수 있다)
  if (phase === 'waiting') return <WaitingRoom />;
  return <Game active={active} />;
}
