import { useEffect, useMemo, useState } from 'react';
import { DIFFICULTY } from '../../engine/ai';
import { BB_CHOICES, BLIND_HANDS_CHOICES, type BotDifficulty, DEFAULT_ROOM_SETTINGS, MAX_PLAYERS, REBUY_CHOICES, type RoomSettings, type RoomSummary, STACK_CHOICES, TURN_CHOICES } from '../../online/protocol';
import { useAccount } from '../../store/accountStore';
import { useOnlineEquity } from '../../store/equityStore';
import { type PreAction, useOnline } from '../../store/onlineStore';
import { useSettings } from '../../store/settingsStore';
import { AccountBox } from '../components/AccountBox';
import { ActionLog } from '../components/ActionLog';
import { BetControls } from '../components/BetControls';
import { ChatPanel } from '../components/ChatPanel';
import { CoachFeedback } from '../components/CoachPanel';
import { EquityPanel } from '../components/EquityPanel';
import { HandRankChart } from '../components/HandRankChart';
import { MultiTable } from '../components/MultiTable';
import type { MVisualState } from '../director/multiVisual';
import { currentHandLabel, won } from '../format';
import { unlockAudio } from '../sound/player';

// 온라인 방 (D-037, D-039, D-040): 로비(계정·공개 방 목록·방 만들기) → 대기방(AI 봇·채팅, 게임 중 입장은 관전) → 게임(예약·보여주기·채팅·반응)

const NAME_KEY = 'holdem-name';
const loadName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

/** 선택지 한 줄 (segmented) */
function Choice<T extends string | number | null>({ label, value, choices, render, onChange, disabled }: { label: string; value: T; choices: readonly T[]; render: (v: T) => string; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="set-line">
      <span className="set-key">{label}</span>
      <div className="segmented">
        {choices.map((c) => (
          <button key={String(c)} type="button" className={value === c ? 'on' : ''} disabled={disabled} onClick={() => onChange(c)}>
            {render(c)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 방 설정 전체 (D-038·D-042). 방 만들기와 대기방이 같이 쓴다 */
function SettingsToggles({ value, onChange, disabled, minPlayers = 2 }: { value: RoomSettings; onChange: (s: RoomSettings) => void; disabled?: boolean; minPlayers?: number }) {
  const set = (p: Partial<RoomSettings>) => onChange({ ...value, ...p });
  const cash = value.mode === 'cash';
  return (
    <div className="room-settings-form">
      <Choice label="시작 칩" value={value.startingStack} choices={STACK_CHOICES} render={(v) => won(v)} onChange={(v) => set({ startingStack: v })} disabled={disabled} />
      <Choice label="블라인드" value={value.startingBB} choices={BB_CHOICES} render={(v) => `${won(v / 2)}/${won(v)}`} onChange={(v) => set({ startingBB: v, startingStack: Math.max(value.startingStack, v * 20) as RoomSettings['startingStack'] })} disabled={disabled} />
      <Choice label="방식" value={value.mode} choices={['tournament', 'cash'] as const} render={(v) => (v === 'cash' ? '캐시 게임' : '토너먼트')} onChange={(v) => set({ mode: v })} disabled={disabled} />
      {!cash && <Choice label="블라인드 상승" value={value.blindHands} choices={BLIND_HANDS_CHOICES} render={(v) => (v === null ? '없음' : `${v}핸드`)} onChange={(v) => set({ blindHands: v })} disabled={disabled} />}
      {!cash && <Choice label="리바이" value={value.rebuys} choices={REBUY_CHOICES} render={(v) => (v === 0 ? '없음' : `${v}회`)} onChange={(v) => set({ rebuys: v })} disabled={disabled} />}
      <Choice label="차례 시간" value={value.turnSeconds} choices={TURN_CHOICES} render={(v) => (v === null ? '무제한' : `${v}초`)} onChange={(v) => set({ turnSeconds: v })} disabled={disabled} />
      <div className="set-line">
        <span className="set-key">최대 인원</span>
        <div className="segmented">
          {Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2).map((n) => (
            <button key={n} type="button" className={value.maxPlayers === n ? 'on' : ''} disabled={disabled || n < minPlayers} onClick={() => set({ maxPlayers: n })}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="room-settings">
        <label className="check">
          <input type="checkbox" disabled={disabled} checked={value.showEquity} onChange={(e) => set({ showEquity: e.target.checked })} /> 📈 실시간 승률
        </label>
        <label className="check">
          <input type="checkbox" disabled={disabled} checked={value.showCoach} onChange={(e) => set({ showCoach: e.target.checked })} /> 🧠 AI 코치
        </label>
        <label className="check" title="모두 올인이면 남은 보드를 두 번 깔아 팟을 반씩 나눕니다">
          <input type="checkbox" disabled={disabled} checked={value.runItTwice} onChange={(e) => set({ runItTwice: e.target.checked })} /> 🔁 런잇 트와이스
        </label>
        <label className="check" title="끄면 게임 중에는 아무도 들어올 수 없습니다">
          <input type="checkbox" disabled={disabled} checked={value.allowSpectators} onChange={(e) => set({ allowSpectators: e.target.checked })} /> 👀 관전 허용
        </label>
      </div>
      <p className="muted small set-hint-line">
        {cash ? '캐시 게임: 칩이 0이 되면 시작 칩으로 다시 살 수 있고(무제한), 블라인드는 오르지 않으며, 방장이 끝낼 때까지 계속합니다. 전적·레이팅에는 들어가지 않습니다.' : '토너먼트: 칩이 0이 되면 탈락(리바이가 있으면 20초 안에 다시 살 수 있음), 한 명이 남으면 끝납니다.'}
      </p>
    </div>
  );
}

/** 방 목록용 설정 요약 */
function settingsBrief(s: RoomSettings): string {
  return [won(s.startingStack), `${won(s.startingBB / 2)}/${won(s.startingBB)}`, s.mode === 'cash' ? '캐시' : s.rebuys ? `리바이 ${s.rebuys}` : '토너', s.turnSeconds === null ? '무제한' : `${s.turnSeconds}초`, s.runItTwice ? '🔁' : ''].filter(Boolean).join(' · ');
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
          👑 {r.host} · {settingsBrief(r.settings)} {r.settings.showEquity ? '📈' : ''}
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
  const account = useAccount((a) => a.user);
  const [typedName, setName] = useState(loadName);
  // 로그인했으면 계정 이름으로 참가한다 (서버도 계정 이름을 쓴다)
  const name = account?.name ?? typedName;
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
      if (!account) localStorage.setItem(NAME_KEY, typedName);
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
        <AccountBox />
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>온라인 테이블</h2>
          <span className="tag">2~{MAX_PLAYERS}명</span>
        </header>
        {account ? (
          <p className="small">
            👤 <b>{account.name}</b> (으)로 참가합니다
          </p>
        ) : (
          <label className="field">
            <span>이름</span>
            <input value={typedName} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="닉네임 (손님)" />
          </label>
        )}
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
  const addBot = useOnline((s) => s.addBot);
  const removeBot = useOnline((s) => s.removeBot);
  const leave = useOnline((s) => s.leave);
  const error = useOnline((s) => s.error);
  const isHost = room.you === room.host;
  const playing = room.status === 'playing';
  const [botLevel, setBotLevel] = useState<BotDifficulty>('normal');
  return (
    <div className="waiting-grid">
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
            <span key={i} className={`member${i === room.you ? ' me' : ''}${room.connected[i] ? '' : ' offline'}`}>
              {i === room.you ? '🙋 ' : room.bots[i] ? '' : '👤 '}
              {p}
              {i === room.host && <span className="host">방장</span>}
              {!room.connected[i] && <span className="host" title="연결이 끊겨 돌아오기를 기다리는 중 (60초)">📶 재연결 대기</span>}
              {playing && <span className="host">{room.seated[i] ? '게임 중' : '대기'}</span>}
              {isHost && !playing && room.bots[i] && (
                <button className="x-btn" onClick={() => removeBot(i)} title="AI 빼기">
                  ✕
                </button>
              )}
            </span>
          ))}
          <span className="member muted">
            {room.players.length} / {room.settings.maxPlayers}
          </span>
        </div>
        {isHost && !playing && room.players.length < room.settings.maxPlayers && (
          <div className="bot-row">
            <span className="small muted">빈자리에 AI</span>
            <div className="segmented">
              {(['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => (
                <button key={d} className={botLevel === d ? 'on' : ''} onClick={() => setBotLevel(d)}>
                  {DIFFICULTY[d].label}
                </button>
              ))}
            </div>
            <button className="btn small-btn" onClick={() => addBot(botLevel)}>🤖 추가</button>
          </div>
        )}
        <SettingsToggles value={room.settings} onChange={setSettings} disabled={!isHost || playing} minPlayers={room.players.length} />
        {isHost && !playing ? (
          <button className="btn primary" disabled={room.players.length < 2} onClick={start}>
            {room.status === 'ended' ? '다시 시작' : '게임 시작'} {room.players.length < 2 && '(2명 이상)'}
          </button>
        ) : (
          !playing && <p className="muted small">방장이 시작하기를 기다리는 중…</p>
        )}
        {error && <p className="neg small">{error}</p>}
      </section>
      <ChatPanel />
    </div>
  );
}

/** 남의 차례에 미리 골라 두는 행동 (내 차례가 오면 조건이 맞을 때만 자동 실행) */
function PreActions({ v }: { v: MVisualState }) {
  const pre = useOnline((s) => s.preAction);
  const setPre = useOnline((s) => s.setPreAction);
  const toCall = Math.min(Math.max(...v.bets) - v.bets[0]!, v.stacks[0]!);
  const opts: { label: string; p: PreAction }[] =
    toCall > 0
      ? [
          { label: '폴드', p: { kind: 'checkFold' } },
          { label: `콜 ${won(toCall)}`, p: { kind: 'call', amount: toCall } },
          { label: '아무거나 콜', p: { kind: 'callAny' } },
        ]
      : [
          { label: '체크/폴드', p: { kind: 'checkFold' } },
          { label: '체크', p: { kind: 'check' } },
          { label: '아무거나 콜', p: { kind: 'callAny' } },
        ];
  const same = (a: PreAction | null, b: PreAction) => !!a && a.kind === b.kind && (a.kind !== 'call' || (b.kind === 'call' && a.amount === b.amount));
  return (
    <div className="pre-actions">
      <span className="small muted">예약</span>
      {opts.map((o) => (
        <label key={o.label} className={`pre-btn${same(pre, o.p) ? ' on' : ''}`}>
          <input type="checkbox" checked={same(pre, o.p)} onChange={() => setPre(same(pre, o.p) ? null : o.p)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** 칩 선물 (D-041): 받는 사람과 금액을 골라 보낸다. 핸드 중에는 두 사람 모두 폴드했을 때만 (서버가 다시 확인한다) */
function DonateBox({ v, names }: { v: MVisualState; names: string[] }) {
  const donate = useOnline((s) => s.donate);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const myStack = v.stacks[0] ?? 0;
  const max = Math.max(0, myStack - v.bb);
  const liveInHand = (s: number) => v.handNo > 0 && !v.result && v.inHand[s] && !v.folded[s];
  const targets = names.map((_, s) => s).filter((s) => s !== 0);
  const chosen = to !== null && targets.includes(to) ? to : (targets[0] ?? null);
  const n = Number(amount.replace(/[^\d]/g, ''));
  const reviving = chosen !== null && v.out[chosen];
  const blocked = v.out[0]
    ? '탈락한 상태에서는 줄 수 없습니다'
    : liveInHand(0)
      ? '내가 핸드에 참가 중 — 폴드한 뒤에 보낼 수 있습니다'
      : chosen !== null && liveInHand(chosen)
        ? `${names[chosen]} 님이 핸드에 참가 중 — 핸드가 끝나면 보낼 수 있습니다`
        : null;
  const ok = chosen !== null && !blocked && Number.isSafeInteger(n) && n > 0 && n <= max && (!reviving || n >= v.bb);
  if (!open) {
    return (
      <button className="chip-btn" onClick={() => setOpen(true)} disabled={targets.length === 0 || max <= 0} title="내 칩을 다른 사람에게 줍니다">
        💸 칩 선물
      </button>
    );
  }
  return (
    <form
      className="donate-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok || chosen === null) return;
        donate(chosen, n);
        setAmount('');
        setOpen(false);
      }}
    >
      <span className="donate-title">💸 칩 선물</span>
      <select value={chosen ?? ''} onChange={(e) => setTo(Number(e.target.value))} aria-label="받는 사람">
        {targets.map((s) => (
          <option key={s} value={s}>
            {names[s]} ({v.out[s] ? '탈락' : won(v.stacks[s] ?? 0)})
          </option>
        ))}
      </select>
      <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} placeholder={`금액 (최대 ${won(max)})`} aria-label="선물 금액" />
      <div className="presets">
        {[
          { label: won(v.bb * 5), n: v.bb * 5 },
          { label: won(v.bb * 10), n: v.bb * 10 },
          { label: '¼', n: Math.floor(myStack / 4) },
          { label: '½', n: Math.floor(myStack / 2) },
        ].map((p) => (
          <button key={p.label} type="button" className="chip-btn" disabled={p.n <= 0 || p.n > max} onClick={() => setAmount(String(Math.min(p.n, max)))}>
            {p.label}
          </button>
        ))}
      </div>
      <button className="btn small-btn primary" disabled={!ok}>보내기</button>
      <button type="button" className="chip-btn" onClick={() => setOpen(false)}>닫기</button>
      {blocked && <span className="small muted donate-hint">{blocked}</span>}
      {!blocked && reviving && <span className="small notice donate-hint">🔄 탈락한 사람에게 {won(v.bb)} 이상 주면 다음 핸드부터 다시 참가합니다</span>}
    </form>
  );
}

/** 탈락 뒤 다시 사기 (D-042) */
function RebuyBox({ v, settings }: { v: MVisualState; settings: RoomSettings }) {
  const rebuy = useOnline((s) => s.rebuy);
  const decline = useOnline((s) => s.declineRebuy);
  const [declined, setDeclined] = useState(false);
  const cash = settings.mode === 'cash';
  const left = cash ? Number.POSITIVE_INFINITY : settings.rebuys - (v.rebuys[0] ?? 0);
  if (declined || left <= 0) return null;
  return (
    <div className="rebuy-box">
      <span>💔 칩이 떨어졌습니다.</span>
      <button className="btn small-btn primary" onClick={rebuy}>
        🔄 다시 사기 ({won(settings.startingStack)}){cash ? '' : ` · ${left}회 남음`}
      </button>
      <button
        className="chip-btn"
        onClick={() => {
          decline();
          setDeclined(true);
        }}
      >
        그만하기
      </button>
      {!cash && <span className="small muted">20초 안에 고르지 않으면 탈락으로 처리됩니다</span>}
    </div>
  );
}

function Game({ active }: { active: boolean }) {
  const s = useOnline();
  const isHost = !!s.room && s.room.you === s.room.host;
  const v = s.visual;
  const settings = s.matchSettings ?? DEFAULT_ROOM_SETTINGS;
  const view = s.view;
  const legal = s.phase === 'human' && view?.legal ? view.legal : null;
  const situation = useMemo(
    () => (view ? { myBet: view.bets[0]!, maxBet: Math.max(...view.bets), potTotal: view.pot + view.bets.reduce((a, b) => a + b, 0), bb: view.bb, street: view.street, key: view.log.length } : null),
    [view],
  );
  const opponents = v.inHand.filter((x, i) => x && i !== 0 && !v.folded[i]).length;
  // 족보표 강조용: 지금 내 패 (관전자·폴드 뒤에는 없음)
  const myHand = useMemo(() => {
    if (s.spectator || v.folded[0]) return null;
    const hole = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === 0 && c.faceUp && c.card >= 0).map((c) => c.card);
    const board = v.cards.filter((c) => c.loc.at === 'board' && c.faceUp).map((c) => c.card);
    return hole.length === 2 ? (currentHandLabel(hole, board)?.name ?? null) : null;
  }, [s.spectator, v.cards, v.folded]);
  useEffect(() => {
    if (s.notice) {
      const t = setTimeout(() => useOnline.setState({ notice: null }), 4000);
      return () => clearTimeout(t);
    }
  }, [s.notice]);

  const turnName = s.turn ? s.names[s.turn.seat] : null;
  const waiting = s.phase === 'others' ? `${turnName ?? '상대'}의 차례…` : s.phase === 'handOver' ? (v.out[0] && !s.spectator ? '탈락 — 다른 사람들의 게임이 이어집니다' : '곧 다음 핸드가 시작됩니다') : '진행 중…';
  const inHand = !s.spectator && v.handNo > 0 && v.inHand[0] && !v.folded[0];
  const canPre = inHand && !v.result && (s.phase === 'others' || s.phase === 'animating') && (v.stacks[0] ?? 0) > 0;
  // 카드 보여주기: 폴드하지 않았고, 폴드로 이겼거나 쇼다운에서 졌을 때 (서버가 다시 확인한다)
  const canShow = inHand && !!v.result && s.phase === 'handOver' && !s.shownSelf && (v.result.endedBy === 'fold' || (v.result.won[0] ?? 0) === 0);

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
          <span className="muted">
            {s.room?.locked ? '🔒 ' : ''}
            {s.room?.title}
          </span>
          {s.spectator && <span className="notice">👀 관전 중</span>}
          {s.conn === 'reconnecting' && <span className="neg small">📶 다시 연결하는 중…</span>}
          {s.notice && <span className="notice">{s.notice}</span>}
          {settings.mode === 'cash' && <span className="tag">캐시 게임</span>}
          <span className="spacer" />
          {isHost && settings.mode === 'cash' && s.phase !== 'matchOver' && (
            <button className="chip-btn" onClick={s.endGame} title="핸드 중이면 이번 핸드가 끝난 뒤에 끝납니다">
              🏁 게임 끝내기
            </button>
          )}
          <button className="chip-btn" onClick={s.leave}>나가기</button>
        </div>
        <div className="table-wrap">
          <MultiTable visual={v} names={s.names} turnSeat={s.turn?.seat ?? null} deadline={s.turn?.deadline || null} turnMs={s.turn?.ms ?? 30_000} hero={s.spectator ? null : 0} reactions={s.reactions} bubbles={s.bubbles} />
          {s.phase === 'matchOver' && v.matchWinner !== null && (
            <div className="overlay">
              <div className={`overlay-card ${v.matchWinner === 0 && !s.spectator ? 'win' : 'lose'}`}>
                <div className="ov-title">{settings.mode === 'cash' ? `${v.matchWinner === 0 && !s.spectator ? '내가' : (s.names[v.matchWinner] ?? '?')} 칩 1위` : v.matchWinner === 0 && !s.spectator ? '우승!' : `${s.names[v.matchWinner] ?? '?'} 우승`}</div>
                <div className="ov-sub">{settings.mode === 'cash' ? '캐시 게임 종료 · ' : ''}{v.handNo}핸드{s.spectator ? '' : ' · 코치 탭에서 내 결정을 복기할 수 있습니다'}</div>
                <button className="btn primary big" onClick={() => useOnline.setState({ phase: 'waiting', spectator: false })}>
                  대기실로
                </button>
              </div>
            </div>
          )}
        </div>
        {s.spectator ? (
          <div className="action-bar center">
            <span className="muted">👀 관전 중 — 이 게임이 끝나면 다음 게임부터 함께합니다</span>
          </div>
        ) : (
          <>
            {canPre && <PreActions v={v} />}
            {v.out[0] && v.handNo > 0 && s.phase !== 'matchOver' && <RebuyBox key={v.rebuys[0] ?? 0} v={v} settings={settings} />}
            <div className="pre-actions util-row">
              {canShow && (
                <button className="btn small-btn show-btn" onClick={s.show} title="진 패는 기본으로 숨겨집니다. 누르면 이번 핸드만 모두에게 공개 (다음 핸드가 시작되면 사라집니다)">
                  🃏 내 카드 보여주기
                </button>
              )}
              {v.handNo > 0 && <DonateBox v={v} names={s.names} />}
            </div>
            <BetControls legal={legal} situation={situation} onAct={s.act} active={active} waitingText={waiting} />
          </>
        )}
        {s.error && <p className="neg small">{s.error}</p>}
      </div>
      <aside className="side-col">
        {settings.showEquity && !s.spectator && <EquityPanel store={useOnlineEquity} opp={opponents > 1 ? `상대 ${opponents}명` : '상대'} />}
        {settings.showCoach && !s.spectator && <CoachFeedback handNo={v.handNo} resting={s.phase === 'handOver' || s.phase === 'matchOver'} idle={v.handNo === 0} />}
        <ChatPanel />
        <HandRankChart current={myHand} />
        <ActionLog log={v.log} who={(seat) => (seat === 0 && !s.spectator ? '나' : (s.names[seat] ?? '?').slice(0, 4))} />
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
