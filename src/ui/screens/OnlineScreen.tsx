import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_ROOM_SETTINGS, MAX_PLAYERS, type RoomSettings, type RoomSummary } from '../../online/protocol';
import { useOnlineEquity } from '../../store/equityStore';
import { useOnline } from '../../store/onlineStore';
import { ActionLog } from '../components/ActionLog';
import { BetControls } from '../components/BetControls';
import { CoachFeedback } from '../components/CoachPanel';
import { EquityPanel } from '../components/EquityPanel';
import { MultiTable } from '../components/MultiTable';
import { won } from '../format';
import { unlockAudio } from '../sound/player';

// 온라인 방 (D-037, D-039): 로비(공개 방 목록·방 만들기, 🔒 비밀번호) → 대기방(2~10명, 게임 중에도 입장해 다음 게임 대기) → 게임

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

const STATUS_TEXT = { waiting: '대기 중', playing: '게임 중', ended: '대기 중' } as const;

/** 방 목록의 한 줄. 잠긴 방은 누르면 비밀번호 칸이 열린다 */
function RoomRow({ r, onJoin }: { r: RoomSummary; onJoin: (password: string | null) => void }) {
  const [askPw, setAskPw] = useState(false);
  const [pw, setPw] = useState('');
  const full = r.players >= r.max;
  return (
    <div className={`room-row${full ? ' full' : ''}`}>
      <div className="room-main">
        <div className="room-title">
          {r.locked && <span title="비밀번호 방">🔒 </span>}
          {r.title}
        </div>
        <div className="muted small">
          👑 {r.host} · {r.settings.showEquity ? '📈' : ''}
          {r.settings.showCoach ? '🧠' : ''}
        </div>
      </div>
      <span className={`room-status ${r.status === 'playing' ? 'playing' : ''}`}>{STATUS_TEXT[r.status]}</span>
      <span className="room-count">
        {r.players}/{r.max}
      </span>
      {askPw ? (
        <form
          className="pw-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.length === 4) onJoin(pw);
          }}
        >
          <input autoFocus className="pw-input" inputMode="numeric" pattern="\d{4}" maxLength={4} placeholder="0000" value={pw} onChange={(e) => setPw(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="비밀번호 4자리" />
          <button className="btn small-btn" disabled={pw.length !== 4}>입장</button>
        </form>
      ) : (
        <button className="btn small-btn" disabled={full} onClick={() => (r.locked ? setAskPw(true) : onJoin(null))} title={r.status === 'playing' ? '대기방에서 기다리다 다음 게임부터 참가합니다' : undefined}>
          {full ? '꽉 참' : r.status === 'playing' ? '대기 참가' : '참가'}
        </button>
      )}
    </div>
  );
}

function Lobby() {
  const s = useOnline();
  const [name, setName] = useState(loadName);
  const [title, setTitle] = useState('');
  const [usePw, setUsePw] = useState(false);
  const [pw, setPw] = useState('');
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_ROOM_SETTINGS);
  const [err, setErr] = useState<string | null>(null);

  // 로비를 열면 서버에 연결해 공개 방 목록을 받는다
  useEffect(() => {
    s.openLobby().catch((e: unknown) => setErr(String((e as Error).message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remember = () => {
    unlockAudio();
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* 저장 못 해도 진행 */
    }
  };
  const pwOk = !usePw || /^\d{4}$/.test(pw);
  const create = () => {
    remember();
    s.create(name, settings, title.trim() || `${name.trim() || '손님'}의 방`, usePw ? pw : null);
  };
  const join = (roomId: string, password: string | null) => {
    remember();
    s.join(roomId, name, password);
  };
  const error = err ?? s.error;

  return (
    <div className="lobby-grid wide">
      <section className="panel">
        <header className="panel-head">
          <h2>온라인 테이블</h2>
          <span className="tag">2~{MAX_PLAYERS}명</span>
        </header>
        <label className="field">
          <span>이름</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="닉네임" />
        </label>
        <p className="panel-note">서버가 덱을 쥐고 각자 자기 카드만 받습니다. 쇼다운에서 공개된 카드만 서로 보입니다.</p>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>열린 방</h2>
          <span className="muted small">{s.conn === 'open' ? `${s.rooms.length}개 · 실시간 갱신` : s.conn === 'connecting' ? '연결 중…' : '연결 안 됨'}</span>
        </header>
        {s.conn === 'closed' && (
          <button className="btn" onClick={() => s.openLobby().catch((e: unknown) => setErr(String((e as Error).message ?? e)))}>
            다시 연결
          </button>
        )}
        {s.conn === 'open' && s.rooms.length === 0 && <p className="muted">아직 열린 방이 없습니다. 아래에서 방을 만들어 보세요.</p>}
        <div className="room-list">
          {s.rooms.map((r) => (
            <RoomRow key={r.id} r={r} onJoin={(p) => join(r.id, p)} />
          ))}
        </div>
        {error && <p className="neg small">{error}</p>}
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>방 만들기</h2>
        </header>
        <label className="field">
          <span>제목</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={24} placeholder={`${name.trim() || '손님'}의 방`} />
        </label>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={usePw} onChange={(e) => setUsePw(e.target.checked)} /> 🔒 비밀번호
          </label>
          {usePw && (
            <input className="pw-input" inputMode="numeric" maxLength={4} placeholder="숫자 4자리" value={pw} onChange={(e) => setPw(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="비밀번호 4자리" />
          )}
        </div>
        <SettingsToggles value={settings} onChange={setSettings} />
        <p className="panel-note">방 설정은 모두에게 똑같이 적용됩니다. 꺼도 기록은 남아 코치 탭에서 나중에 분석할 수 있습니다.</p>
        <button className="btn primary" disabled={s.conn !== 'open' || !pwOk} onClick={create}>
          방 만들기
        </button>
        {!pwOk && <span className="muted small"> 비밀번호는 숫자 4자리</span>}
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
  const playing = room.status === 'playing';
  return (
    <div className="lobby-grid">
      <section className="panel">
        <header className="panel-head">
          <h2>
            {room.locked && '🔒 '}
            {room.title}
          </h2>
          <button className="chip-btn" onClick={leave}>나가기</button>
        </header>
        {playing && <p className="notice">🎲 게임이 진행 중입니다. 이 방에서 기다리면 다음 게임부터 함께합니다.</p>}
        {room.status === 'ended' && <p className="muted small">게임이 끝났습니다. 방장이 다시 시작할 수 있습니다.</p>}
        <div className="member-list">
          {room.players.map((p, i) => (
            <span key={i} className={`member${i === room.you ? ' me' : ''}`}>
              {i === room.you ? '🙋 ' : '👤 '}
              {p}
              {i === room.host && <span className="host">방장</span>}
              {playing && <span className="host">{room.seated[i] ? '게임 중' : '대기'}</span>}
            </span>
          ))}
          <span className="member muted">
            {room.players.length} / {MAX_PLAYERS}
          </span>
        </div>
        <SettingsToggles value={room.settings} onChange={setSettings} disabled={!isHost || playing} />
        {isHost && !playing ? (
          <button className="btn primary" disabled={room.players.length < 2} onClick={start}>
            {room.status === 'ended' ? '다시 시작' : '게임 시작'} {room.players.length < 2 && '(2명 이상)'}
          </button>
        ) : (
          !playing && <p className="muted small">방장이 시작하기를 기다리는 중…</p>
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
          <span className="muted">{s.room?.locked ? '🔒 ' : ''}{s.room?.title}</span>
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
  // 마지막 핸드 연출이 끝날 때까지는 게임 화면을 유지한다 (서버는 이미 'ended'를 보냈을 수 있다).
  // 게임 중에 들어온 사람은 다음 게임까지 대기방
  if (phase === 'waiting') return <WaitingRoom />;
  return <Game active={active} />;
}
