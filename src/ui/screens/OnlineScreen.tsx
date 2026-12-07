import { useEffect, useMemo, useState } from 'react';
import { DIFFICULTY } from '../../engine/ai';
import { BB_CHOICES, BLIND_HANDS_CHOICES, type BotDifficulty, DEFAULT_ROOM_SETTINGS, MAX_PLAYERS, type RoomSettings, type RoomSummary, STACK_CHOICES, TURN_CHOICES } from '../../online/protocol';
import { useAccount } from '../../store/accountStore';
import { useOnlineEquity } from '../../store/equityStore';
import { type PreAction, useOnline } from '../../store/onlineStore';
import { type DrawerId, useSettings } from '../../store/settingsStore';
import { useNav } from '../../store/navStore';
import { AccountBox } from '../components/AccountBox';
import { Avatar, isBotName } from '../components/Avatar';
import { BetControls } from '../components/BetControls';
import { ChatPanel } from '../components/ChatPanel';
import { CoachFeedback } from '../components/CoachPanel';
import { type DrawerItem, TableDrawers } from '../components/Drawers';
import { EquityPanel } from '../components/EquityPanel';
import { HandRankChart } from '../components/HandRankChart';
import { MultiTable } from '../components/MultiTable';
import { StableBar } from '../components/StableBar';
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
  return (
    <div className="room-settings-form">
      <Choice label="시작 칩" value={value.startingStack} choices={STACK_CHOICES} render={(v) => won(v)} onChange={(v) => set({ startingStack: v })} disabled={disabled} />
      <Choice label="블라인드" value={value.startingBB} choices={BB_CHOICES} render={(v) => `${won(v / 2)}/${won(v)}`} onChange={(v) => set({ startingBB: v, startingStack: Math.max(value.startingStack, v * 20) as RoomSettings['startingStack'] })} disabled={disabled} />
      <Choice label="블라인드 상승" value={value.blindHands} choices={BLIND_HANDS_CHOICES} render={(v) => (v === null ? '없음' : `${v}핸드`)} onChange={(v) => set({ blindHands: v })} disabled={disabled} />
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
        <label className="check" title="정원이 찬 방과 진행 중인 게임의 관전을 허용합니다">
          <input type="checkbox" disabled={disabled} checked={value.allowSpectators} onChange={(e) => set({ allowSpectators: e.target.checked })} /> 👀 관전 허용
        </label>
      </div>
      <p className="muted small set-hint-line">
        칩이 0이 되면 탈락, 한 명이 남으면 끝납니다.
      </p>
    </div>
  );
}

/** 방 목록용 설정 요약 */
function settingsBrief(s: RoomSettings): string {
  return [won(s.startingStack), `${won(s.startingBB / 2)}/${won(s.startingBB)}`, s.turnSeconds === null ? '무제한' : `${s.turnSeconds}초`].join(' · ');
}

const STATUS_TEXT = { waiting: '대기 중', playing: '게임 중', ended: '대기 중' } as const;

/** 방 카드의 참가자 줄 (D-054): 방장 아바타 + 나머지 사람 수만큼 채워진 자리 + 빈자리 (이름은 방장만 안다) */
function SeatDots({ host, players, max }: { host: string; players: number; max: number }) {
  const shown = Math.min(max, 10);
  return (
    <div className="seat-dots" aria-label={`${players}명 / ${max}명`}>
      <span className="seat-dot host" title={`👑 ${host}`}>
        <Avatar name={host} bot={isBotName(host)} size={24} />
      </span>
      {Array.from({ length: Math.max(0, shown - 1) }, (_, i) => (
        <span key={i} className={`seat-dot${i < players - 1 ? ' taken' : ''}`} />
      ))}
    </div>
  );
}

/** 방 카드 (D-054). 잠긴 방은 참가를 누르면 비밀번호 칸이 열린다 */
function RoomCard({ r, onJoin }: { r: RoomSummary; onJoin: (password: string | null) => void }) {
  const [askPw, setAskPw] = useState(false);
  const [pw, setPw] = useState('');
  const full = r.players >= r.max;
  const blocked = !r.settings.allowSpectators && (full || r.status === 'playing');
  const joinLabel = full ? (blocked ? '관전 불가' : '관전하기') : r.status === 'playing' ? (blocked ? '게임 진행 중' : '관전 · 다음 게임 참가') : '참가하기';
  return (
    <div className={`room-card${full ? ' full' : ''}${r.status === 'playing' ? ' playing' : ''}`}>
      <div className="room-card-head">
        <div className="room-title">
          {r.locked && <span title="비밀번호 방">🔒 </span>}
          {r.title}
        </div>
        <span className={`room-status ${r.status === 'playing' ? 'playing' : ''}`}>{r.status === 'playing' ? '🎲 ' : '⏳ '}{STATUS_TEXT[r.status]}</span>
      </div>
      <SeatDots host={r.host} players={r.players} max={r.max} />
      <div className="room-badges">
        <span className="rbadge">💰 {won(r.settings.startingStack)}</span>
        <span className="rbadge">블라인드 {won(r.settings.startingBB / 2)}/{won(r.settings.startingBB)}</span>
        <span className="rbadge">{r.settings.turnSeconds === null ? '⏱ 무제한' : `⏱ ${r.settings.turnSeconds}초`}</span>
        {r.settings.showEquity && <span className="rbadge">📈</span>}
        {r.settings.showCoach && <span className="rbadge">🧠</span>}
        {(r.spectators ?? 0) > 0 && <span className="rbadge">👀 관전 {r.spectators}명</span>}
        {full && r.settings.allowSpectators && <span className="rbadge">자리 마감 · 관전 가능</span>}
      </div>
      <div className="room-card-foot">
        <span className="room-count">
          👑 {r.host} · {r.players}/{r.max}
        </span>
        {askPw ? (
          <form
            className="pw-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (pw.length === 4 && !blocked) onJoin(pw);
            }}
          >
            <input autoFocus className="pw-input" inputMode="numeric" pattern="\d{4}" maxLength={4} placeholder="0000" value={pw} onChange={(e) => setPw(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="비밀번호 4자리" />
            <button className="btn small-btn primary" disabled={pw.length !== 4 || blocked}>{joinLabel}</button>
          </form>
        ) : (
          <button className="btn small-btn primary" disabled={blocked} onClick={() => (r.locked ? setAskPw(true) : onJoin(null))} title={full && !blocked ? '플레이어 자리를 차지하지 않고 관전합니다' : undefined}>
            {joinLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function Lobby() {
  const s = useOnline();
  const account = useAccount((a) => a.user);
  const setTab = useNav((n) => n.setTab);
  const [typedName, setName] = useState(loadName);
  // 로그인했으면 계정 이름으로 참가한다 (서버도 계정 이름을 쓴다)
  const name = account?.name ?? typedName;
  const [title, setTitle] = useState('');
  const [usePw, setUsePw] = useState(false);
  const [pw, setPw] = useState('');
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_ROOM_SETTINGS);
  const [err, setErr] = useState<string | null>(null);
  // 방 만들기 폼은 접혀 있다가 큰 버튼으로 연다 (D-054)
  const [creating, setCreating] = useState(false);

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
  const defaultTitle = `${name.trim() || '손님'}의 방`;
  const create = () => {
    remember();
    s.create(name, settings, title.trim() || defaultTitle, usePw ? pw : null);
  };
  const join = (roomId: string, password: string | null) => {
    remember();
    s.join(roomId, name, password);
  };
  /** 빠른 참가 (D-054): 사람이 기다리는 공개 방(잠기지 않고 자리가 있는) 중 사람이 많은 곳으로, 없으면 기본 설정으로 방을 만든다 — 기존 join/create 메시지만 쓴다 */
  const quickJoin = () => {
    remember();
    const open = s.rooms.filter((r) => r.status !== 'playing' && !r.locked && r.players < r.max && r.players >= 1).sort((a, b) => b.players - a.players);
    if (open[0]) s.join(open[0].id, name, null);
    else s.create(name, DEFAULT_ROOM_SETTINGS, defaultTitle, null);
  };
  const error = err ?? s.error;
  const online = s.conn === 'open';
  const waitingRooms = s.rooms.filter((r) => r.status !== 'playing' && !r.locked && r.players < r.max).length;

  return (
    <div className="lobby-grid wide">
      <section className="panel lobby-hero">
        <header className="identity-heading">
          <h2>{account ? '게임에 참가하기' : '닉네임으로 바로 시작'}</h2>
          <p>{account ? '로그인한 계정 이름으로 참가합니다.' : '가입 없이도 플레이할 수 있어요. 게임에서 쓸 이름을 정해 주세요.'}</p>
        </header>
        <div className="lobby-name">
          {account ? (
            <span className="small">
              👤 <b>{account.name}</b> (으)로 참가합니다
            </span>
          ) : (
            <div className="identity-field nickname-field">
              <label htmlFor="game-nickname">게임 닉네임 <span className="field-optional">선택</span></label>
              <input id="game-nickname" name="nickname" value={typedName} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="예: 포커하는곰" autoComplete="nickname" aria-describedby="nickname-help" />
              <span className="field-help" id="nickname-help">최대 16자 · 비워 두면 ‘손님’으로 참가합니다.</span>
            </div>
          )}
          <span className="tag">2~{MAX_PLAYERS}명 · 토너먼트</span>
        </div>
        <div className="hero-buttons">
          <button className="hero-btn quick" disabled={!online} onClick={quickJoin} title="사람이 기다리는 공개 방에 바로 들어갑니다. 없으면 기본 설정으로 방을 만듭니다">
            <span className="hero-icon" aria-hidden>⚡</span>
            <span className="hero-title">빠른 참가</span>
            <span className="hero-sub">{online ? (waitingRooms ? `기다리는 방 ${waitingRooms}개` : '방이 없으면 새로 만듭니다') : '연결 중…'}</span>
          </button>
          <button className={`hero-btn create hero-create${creating ? ' on' : ''}`} disabled={!online} onClick={() => setCreating((c) => !c)} aria-expanded={creating}>
            <span className="hero-icon" aria-hidden>➕</span>
            <span className="hero-title">방 만들기</span>
            <span className="hero-sub">칩·블라인드·인원을 정해서</span>
          </button>
          <button className="hero-btn practice" onClick={() => setTab('table')}>
            <span className="hero-icon" aria-hidden>🤖</span>
            <span className="hero-title">AI와 연습</span>
            <span className="hero-sub">1대1 컴퓨터 대전</span>
          </button>
        </div>
        {error && <p className="neg small">{error}</p>}
      </section>

      <section className="panel account-panel">
        <AccountBox />
      </section>

      {creating && (
        <section className="panel create-form">
          <header className="panel-head">
            <h2>방 만들기</h2>
            <button className="chip-btn" onClick={() => setCreating(false)}>닫기</button>
          </header>
          <label className="field">
            <span>제목</span>
            <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={24} placeholder={defaultTitle} />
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
          <button className="btn primary create-submit" disabled={s.conn !== 'open' || !pwOk} onClick={create}>
            방 만들기
          </button>
          {!pwOk && <span className="muted small"> 비밀번호는 숫자 4자리</span>}
        </section>
      )}

      <section className="panel">
        <header className="panel-head">
          <h2>열린 방</h2>
          <span className="muted small">{s.conn === 'open' ? `${s.rooms.length}개` : s.conn === 'connecting' ? '연결 중…' : '연결 안 됨'}</span>
        </header>
        {s.conn === 'closed' && (
          <button className="btn" onClick={() => s.openLobby().catch((e: unknown) => setErr(String((e as Error).message ?? e)))}>
            다시 연결
          </button>
        )}
        {s.conn === 'open' && s.rooms.length === 0 && <p className="muted">아직 열린 방이 없습니다. 빠른 참가나 방 만들기를 눌러 보세요.</p>}
        <div className="room-list cards">
          {s.rooms.map((r) => (
            <RoomCard key={r.id} r={r} onJoin={(p) => join(r.id, p)} />
          ))}
        </div>
      </section>
    </div>
  );
}

/** 대기방 좌석 미리보기 (D-054): 최대 인원만큼 자리, 앉은 사람은 아바타·이름 */
function SeatPreview({ room, isHost, onRemoveBot }: { room: NonNullable<ReturnType<typeof useOnline.getState>['room']>; isHost: boolean; onRemoveBot: (i: number) => void }) {
  const playing = room.status === 'playing';
  const participants = room.players.map((_, i) => i).filter((i) => !room.observers?.[i]);
  const slots = room.settings.maxPlayers;
  return (
    <div className="seat-preview">
      {Array.from({ length: slots }, (_, slot) => {
        const i = participants[slot] ?? -1;
        const p = room.players[i];
        if (p === undefined) {
          return (
            <div key={`empty-${slot}`} className="wseat empty">
              <span className="wseat-avatar" />
              <span className="wseat-name muted">빈자리</span>
            </div>
          );
        }
        const me = i === room.you;
        return (
          <div key={i} className={`wseat${me ? ' me' : ''}${room.connected[i] ? '' : ' offline'}${room.bots[i] ? ' bot' : ''}`}>
            <span className="wseat-avatar">
              <Avatar name={p} bot={!!room.bots[i]} size={44} />
              {i === room.host && <span className="wseat-crown" title="방장">👑</span>}
              {isHost && !playing && room.bots[i] && (
                <button className="x-btn wseat-x" onClick={() => onRemoveBot(i)} title="AI 빼기" aria-label={`${p} 빼기`}>
                  ✕
                </button>
              )}
            </span>
            <span className="wseat-name" title={p}>
              {me ? `${p} (나)` : p}
            </span>
            {!room.connected[i] && <span className="wseat-tag" title="연결이 끊겨 돌아오기를 기다리는 중 (60초)">📶 재연결 대기</span>}
            {playing && <span className="wseat-tag">{room.seated[i] ? '게임 중' : '대기'}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** 방장에게만 표시. 대상 ID를 유지하므로 목록이 바뀌어도 다른 사람을 강퇴하지 않는다. */
function HostControls() {
  const room = useOnline((s) => s.room);
  const kick = useOnline((s) => s.kick);
  const [pending, setPending] = useState<string | null>(null);
  if (!room || room.you !== room.host) return null;
  const members = room.players.map((name, i) => ({ id: room.memberIds?.[i], name, i }))
    .filter((m) => m.i !== room.you && m.id);
  const target = members.find((m) => m.id === pending);
  return (
    <details className="host-controls">
      <summary>👑 참가자 관리</summary>
      {members.length === 0 && <p className="small muted">다른 참가자가 없습니다.</p>}
      {members.map((m) => (
        <div className="host-member" key={m.id}>
          <span className="host-member-name">{m.name}</span>
          <span className="small muted">{room.bots[m.i] ? 'AI' : !room.connected[m.i] ? '재연결 대기' : room.observers?.[m.i] || room.status === 'playing' && !room.seated[m.i] ? '관전' : ''}</span>
          <button className="chip-btn neg" onClick={() => setPending(m.id!)} aria-label={`${m.name} 강퇴`}>강퇴</button>
        </div>
      ))}
      {target && (
        <div className="kick-confirm" role="group" aria-label="강퇴 확인">
          <p><strong>{target.name}</strong> 님을 강퇴할까요?{room.status === 'playing' && ' 진행 중인 게임에서 즉시 퇴장 처리됩니다.'}</p>
          <button className="btn small-btn" onClick={() => { kick(target.id!); setPending(null); }}>강퇴하기</button>
          <button className="chip-btn" onClick={() => setPending(null)}>취소</button>
        </div>
      )}
    </details>
  );
}

function SpectatorNotice() {
  const room = useOnline((s) => s.room);
  const takeSeat = useOnline((s) => s.takeSeat);
  if (!room) return null;
  const observer = room.observers?.[room.you];
  const full = room.players.filter((_, i) => !room.observers?.[i]).length >= room.settings.maxPlayers;
  return (
    <div className="spectator-notice">
      <span>{observer ? '👀 관전 중 · 플레이어 자리를 차지하지 않습니다.' : '👀 이번 게임은 관전하며, 다음 게임부터 참가합니다.'}</span>
      {observer && <button className="btn small-btn" disabled={full} onClick={takeSeat}>{full ? '빈자리 기다리는 중' : room.status === 'playing' ? '다음 게임 참가하기' : '빈자리로 참가하기'}</button>}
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
  const participantCount = room.players.filter((_, i) => !room.observers?.[i]).length;
  const observers = room.players.filter((_, i) => room.observers?.[i]);
  const [botLevel, setBotLevel] = useState<BotDifficulty>('normal');
  return (
    <div className="waiting-grid">
      <section className="panel waiting-room">
        <header className="panel-head">
          <h2>
            {room.locked && '🔒 '}
            {room.title}
          </h2>
          <span className="head-tags">
            <span className="tag">
              참가 {participantCount} / {room.settings.maxPlayers}명 · 관전 {observers.length}명
            </span>
            <button className="chip-btn" onClick={leave}>나가기</button>
          </span>
        </header>
        {room.observers?.[room.you] ? <SpectatorNotice /> : playing && <p className="notice">🎲 게임이 진행 중입니다. 이 방에서 기다리면 다음 게임부터 함께합니다.</p>}
        {room.status === 'ended' && <p className="muted small">게임이 끝났습니다. 방장이 다시 시작할 수 있습니다.</p>}
        <SeatPreview room={room} isHost={isHost} onRemoveBot={removeBot} />
        {observers.length > 0 && <p className="spectator-list">👀 관전 중: {observers.join(', ')}</p>}
        <HostControls />
        {isHost && !playing && participantCount < room.settings.maxPlayers && (
          <div className="bot-row">
            <span className="small muted">빈자리에 AI</span>
            <div className="segmented">
              {(['easy', 'normal', 'hard', 'master'] as BotDifficulty[]).map((d) => (
                <button key={d} className={botLevel === d ? 'on' : ''} onClick={() => setBotLevel(d)}>
                  {DIFFICULTY[d].label}
                </button>
              ))}
            </div>
            <button className="btn small-btn" onClick={() => addBot(botLevel)}>🤖 추가</button>
          </div>
        )}
        <SettingsToggles value={room.settings} onChange={setSettings} disabled={!isHost || playing} minPlayers={participantCount} />
        {isHost && !playing ? (
          <button className="btn primary big start-btn" disabled={participantCount < 2} onClick={start}>
            {room.status === 'ended' ? '다시 시작' : '게임 시작'} {participantCount < 2 && '(2명 이상)'}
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

function Game({ active }: { active: boolean }) {
  const s = useOnline();
  const v = s.visual;
  const view = s.view;
  const legal = s.phase === 'human' && view?.legal ? view.legal : null;
  const situation = useMemo(
    () =>
      view
        ? {
            myBet: view.bets[0]!,
            maxBet: Math.max(...view.bets),
            potTotal: view.pot + view.bets.reduce((a, b) => a + b, 0),
            bb: view.bb,
            street: view.street,
            key: view.log.length,
            // 남은 상대 중 가장 많이 받을 수 있는 사람 (나 = 좌석 0)
            coverTo: Math.max(0, ...view.bets.map((b, d) => (d !== 0 && view.inHand[d] && !view.folded[d] ? b + view.stacks[d]! : 0))),
          }
        : null,
    [view],
  );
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
          <span className="spacer" />
          <button className="chip-btn" onClick={s.leave}>나가기</button>
        </div>
        <HostControls />
        <div className="table-wrap">
          <div className="stage-slot">
          <MultiTable visual={v} names={s.names} turnSeat={s.turn?.seat ?? null} deadline={s.turn?.deadline || null} turnMs={s.turn?.ms ?? 30_000} hero={s.spectator ? null : 0} reactions={s.reactions} bubbles={s.bubbles} fit />
          {s.phase === 'matchOver' && v.matchWinner !== null && (
            <div className="overlay">
              <div className={`overlay-card ${v.matchWinner === 0 && !s.spectator ? 'win' : 'lose'}`}>
                <div className="ov-title">{v.matchWinner === 0 && !s.spectator ? '우승!' : `${s.names[v.matchWinner] ?? '?'} 우승`}</div>
                <div className="ov-sub">{v.handNo}핸드</div>
                <button className="btn primary big" onClick={() => useOnline.setState({ phase: 'waiting', spectator: false })}>
                  대기실로
                </button>
              </div>
            </div>
          )}
          </div>
          <OnlineDrawers v={v} myHand={myHand} />
        </div>
        {s.spectator ? (
          <div className="action-bar center">
            <SpectatorNotice />
          </div>
        ) : (
          <StableBar mode="bottom">
            {canPre && <PreActions v={v} />}
            {v.out[0] && v.handNo > 0 && s.phase !== 'matchOver' && <div className="muted small">💔 탈락했습니다. 게임이 끝날 때까지 지켜볼 수 있습니다.</div>}
            <div className="pre-actions util-row">
              {canShow && (
                <button className="btn small-btn show-btn" onClick={s.show} title="진 패는 기본으로 숨겨집니다. 누르면 이번 핸드만 모두에게 공개 (다음 핸드가 시작되면 사라집니다)">
                  🃏 내 카드 보여주기
                </button>
              )}
              {v.handNo > 0 && <DonateBox v={v} names={s.names} />}
            </div>
            <BetControls legal={legal} situation={situation} onAct={s.act} active={active} waitingText={waiting} />
          </StableBar>
        )}
        {s.error && <p className="neg small">{s.error}</p>}
      </div>
    </div>
  );
}

/** 온라인 게임의 테이블 위 서랍 (D-054): 승률·코치(방 설정이 켜져 있고 관전이 아닐 때)·채팅(새 글이면 점)·족보표 */
function OnlineDrawers({ v, myHand }: { v: MVisualState; myHand: string | null }) {
  const spectator = useOnline((s) => s.spectator);
  const phase = useOnline((s) => s.phase);
  const chatCount = useOnline((s) => s.chat.length);
  const settings = useOnline((s) => s.matchSettings) ?? DEFAULT_ROOM_SETTINGS;
  const drawers = useSettings((s) => s.drawers);
  const update = useSettings((s) => s.update);
  const setDrawer = (id: DrawerId, open: boolean) => update({ drawers: { ...drawers, [id]: open } });
  const items: DrawerItem[] = [
    ...(settings.showEquity && !spectator ? [{ id: 'equity', icon: '📈', label: '승률', open: drawers.equity, onToggle: (o: boolean) => setDrawer('equity', o), render: () => <EquityPanel store={useOnlineEquity} /> }] : []),
    ...(settings.showCoach && !spectator
      ? [{ id: 'coach', icon: '🧠', label: '코치', open: drawers.coach, onToggle: (o: boolean) => setDrawer('coach', o), render: () => <CoachFeedback handNo={v.handNo} resting={phase === 'handOver' || phase === 'matchOver'} idle={v.handNo === 0} /> }]
      : []),
    { id: 'chat', icon: '💬', label: '채팅', open: drawers.chat, count: chatCount, onToggle: (o: boolean) => setDrawer('chat', o), render: () => <ChatPanel /> },
    { id: 'ranks', icon: '🃏', label: '족보', open: drawers.ranks, onToggle: (o: boolean) => setDrawer('ranks', o), render: () => <HandRankChart current={myHand} /> },
  ];
  return <TableDrawers items={items} />;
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
