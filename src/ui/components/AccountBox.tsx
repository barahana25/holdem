import { useEffect, useId, useState } from 'react';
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
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const id = useId();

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
    if (a.busy) return;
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
      <header className="identity-heading">
        <h2>계정으로 기록 남기기 <span className="field-optional">선택</span></h2>
        <p>로그인하면 전적·랭킹·업적이 저장됩니다. 계정 이름이 게임에도 표시됩니다.</p>
      </header>
      <div className="account-modes" role="group" aria-label="로그인 또는 회원가입">
        {(['login', 'register'] as const).map((value) => (
          <button key={value} type="button" aria-pressed={mode === value} className={mode === value ? 'on' : ''} disabled={a.busy}
            onClick={() => { setMode(value); setShowPassword(false); useAccount.setState({ error: null }); }}>
            {value === 'login' ? '로그인' : '회원가입'}
          </button>
        ))}
      </div>
      <div className="account-fields">
        <div className="identity-field">
          <label htmlFor={`${id}-name`}>계정 이름</label>
          <input id={`${id}-name`} name="username" value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === 'login' ? '가입할 때 정한 이름' : '예: holdem_player'} required minLength={2} maxLength={16} pattern="[0-9A-Za-z가-힣_]{2,16}" title="한글·영문·숫자·밑줄(_)로 2~16자" autoComplete="username" autoCapitalize="none" spellCheck={false} disabled={a.busy} aria-describedby={`${id}-name-help`} />
          <span className="field-help" id={`${id}-name-help`}>한글·영문·숫자·_ 사용 · 2~16자</span>
        </div>
        <div className="identity-field">
          <label htmlFor={`${id}-password`}>비밀번호</label>
          <div className="password-control">
            <input id={`${id}-password`} name="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={mode === 'login' ? '계정 비밀번호 입력' : '6자 이상으로 정해 주세요'} type={showPassword ? 'text' : 'password'} required minLength={6} maxLength={64} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} disabled={a.busy} aria-describedby={`${id}-password-help`} onKeyUp={(e) => setCapsLock(e.getModifierState('CapsLock'))} onBlur={() => setCapsLock(false)} />
            <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'} aria-pressed={showPassword}>{showPassword ? '숨기기' : '보기'}</button>
          </div>
          <span className="field-help" id={`${id}-password-help`}>{capsLock ? 'Caps Lock이 켜져 있습니다.' : '6~64자 · 대문자와 소문자를 구분합니다.'}</span>
        </div>
      </div>
      {a.error && <p className="account-error" role="alert">{a.error}</p>}
      <button className="btn primary account-submit" disabled={a.busy} aria-busy={a.busy}>
        {a.busy ? '처리 중…' : mode === 'login' ? '로그인' : '계정 만들기'}
      </button>
    </form>
  );
}
