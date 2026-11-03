import { useState } from 'react';
import { useGame } from '../../store/gameStore';
import { useNav } from '../../store/navStore';

// 온라인 1대1 로비 (D-034): 방 만들기(코드 공유) / 코드로 참가. 둘이 모이면 테이블 탭에서 대전한다.

const NAME_KEY = 'holdem-name';
const loadName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

export function OnlineScreen() {
  const online = useGame((s) => s.online);
  const create = useGame((s) => s.onlineCreate);
  const join = useGame((s) => s.onlineJoin);
  const leave = useGame((s) => s.onlineLeave);
  const setTab = useNav((s) => s.setTab);
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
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

  if (online && online.status !== 'ended' && online.roomId) {
    const waiting = online.status === 'waiting';
    return (
      <div className="lobby">
        <section className="panel">
          <header className="panel-head">
            <h2>{waiting ? '상대를 기다리는 중' : '대전 중'}</h2>
            <button className="chip-btn" onClick={leave}>나가기</button>
          </header>
          <div className="room-code">
            <span className="muted small">방 코드</span>
            <b>{online.roomId}</b>
            <button className="chip-btn" onClick={() => void navigator.clipboard?.writeText(online.roomId)}>복사</button>
          </div>
          <div className="players">
            {online.players.map((p, i) => (
              <span key={i} className={`player${p ? '' : ' empty'}`}>
                {i === online.seat ? '🙋 ' : '👤 '}
                {p ?? '빈자리'}
              </span>
            ))}
          </div>
          {waiting ? (
            <p className="muted small">상대에게 코드를 알려 주세요. 들어오면 바로 시작합니다.</p>
          ) : (
            <button className="btn primary" onClick={() => setTab('table')}>테이블로 ▶</button>
          )}
          {online.error && <p className="neg small">{online.error}</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="lobby">
      <section className="panel">
        <header className="panel-head">
          <h2>온라인 1대1</h2>
          <span className="tag">같은 서버에 접속한 두 사람</span>
        </header>
        <p className="panel-note">서버가 덱을 쥐고 각자에게 자기 카드만 보냅니다. 핸드가 끝나면 양쪽 카드가 공개되고, 코치가 내 결정을 평가합니다.</p>
        <label className="field">
          <span>이름</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="닉네임" />
        </label>
        <div className="lobby-actions">
          <button className="btn primary" disabled={busy} onClick={() => void go(() => create(name))}>
            방 만들기
          </button>
          <span className="muted">또는</span>
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={5} placeholder="방 코드" className="code-input" />
          <button className="btn" disabled={busy || code.length < 5} onClick={() => void go(() => join(code, name))}>
            참가
          </button>
        </div>
        {(err ?? online?.error) && <p className="neg small">{err ?? online?.error}</p>}
        {location.port === '5199' && <p className="muted small">개발 모드: `npm run dev`가 클라이언트(5199)와 서버(5200)를 같이 띄웁니다.</p>}
        <p className="muted small">친구에게 이 페이지 주소와 방 코드를 보내면 됩니다.</p>
      </section>
    </div>
  );
}
