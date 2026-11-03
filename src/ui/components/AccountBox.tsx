import { useEffect, useState } from 'react';
import { useAccount } from '../../store/accountStore';
import { useNav } from '../../store/navStore';
import { useOnline } from '../../store/onlineStore';

// 로그인·가입 (D-040). 계정이 없어도 손님으로 온라인 게임을 할 수 있다 — 계정은 서버 전적·랭킹·업적용.

export function AccountBox() {
  const a = useAccount();
  const reauth = useOnline((s) => s.reauth);
  const setTab = useNav((s) => s.setTab);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');

  useEffect(() => {
    void a.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (a.user) {
    const p = a.profile;
    return (
      <div className="account-box">
        <span>
          👤 <b>{a.user.name}</b>
          {p && (
            <span className="muted small">
              {' '}
              · 레이팅 {p.rating} · {p.wins}승 / {p.matches}게임 · 업적 {p.achievements.length}
            </span>
          )}
        </span>
        <span className="spacer" />
        <button className="chip-btn" onClick={() => setTab('ranking')}>🏅 랭킹·업적</button>
        <button className="chip-btn" onClick={() => void a.logout()}>로그아웃</button>
      </div>
    );
  }

  const submit = async () => {
    const ok = mode === 'login' ? await a.login(name.trim(), pw) : await a.register(name.trim(), pw);
    if (ok) {
      setPw('');
      reauth();
    }
  };
  return (
    <form
      className="account-box form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <span className="muted small">계정이 있으면 서버에 전적·랭킹·업적이 쌓입니다 (없어도 손님으로 플레이 가능)</span>
      <div className="account-fields">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="계정 이름" maxLength={16} autoComplete="username" />
        <input value={pw} onChange={(e) => setPw(e.target.value)} placeholder="비밀번호 (6자 이상)" type="password" maxLength={64} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        <button className="btn small-btn primary" disabled={a.busy || name.trim().length < 2 || pw.length < 6}>
          {mode === 'login' ? '로그인' : '가입'}
        </button>
        <button type="button" className="chip-btn" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? '처음이면 가입' : '이미 있으면 로그인'}
        </button>
      </div>
      {a.error && <span className="neg small">{a.error}</span>}
    </form>
  );
}
