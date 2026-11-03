import { useEffect, useMemo, useState } from 'react';
import { getLegalActions } from '../../engine/game';
import { useGame } from '../../store/gameStore';
import { won } from '../format';
import { useHotkeys } from '../hooks/useHotkeys';

// 행동 버튼 + 레이즈 슬라이더 + 단축키 (F 폴드, C 체크/콜, R 레이즈, A 올인, ←/→ 금액, Space 다음 핸드)

/** active: 테이블 탭이 보일 때만 단축키를 받는다 */
export function ActionBar({ active }: { active: boolean }) {
  const match = useGame((s) => s.match);
  const phase = useGame((s) => s.phase);
  const act = useGame((s) => s.act);
  const nextHand = useGame((s) => s.nextHand);
  const newMatch = useGame((s) => s.newMatch);
  const online = useGame((s) => s.online);
  const view = useGame((s) => s.onlineView);

  // 로컬(엔진 상태) 또는 온라인(서버가 보낸 내 시점)에서 같은 모양으로 꺼낸다
  const hand = useMemo(() => {
    if (view) return { bets: view.bets, pot: view.pot, bb: view.bb, street: view.street, log: view.log, legal: view.legal };
    const h = match?.hand;
    return h && !h.result ? { bets: h.bets, pot: h.pot, bb: h.bb, street: h.street, log: h.log, legal: getLegalActions(h) } : null;
  }, [view, match]);
  const legal = phase === 'human' && hand ? hand.legal : null;

  // 레이즈 프리셋: 팟 크기 기준 (콜한 뒤의 팟에 대한 비율만큼 더 올림)
  const presets = useMemo(() => {
    if (!legal?.canRaise || !hand) return [];
    const bet = Math.max(hand.bets[0], hand.bets[1]);
    const toCall = bet - hand.bets[0];
    const potAfterCall = hand.pot + hand.bets[0] + hand.bets[1] + toCall;
    const clamp = (x: number) => Math.min(Math.max(Math.round(x / hand.bb * 2) * hand.bb / 2, legal.minRaiseTo!), legal.maxRaiseTo!);
    const list: { label: string; to: number }[] = [];
    if (hand.street === 'preflop' && bet === hand.bb) list.push({ label: '2.5BB', to: clamp(hand.bb * 2.5) });
    list.push({ label: '½팟', to: clamp(bet + potAfterCall / 2) }, { label: '¾팟', to: clamp(bet + potAfterCall * 0.75) }, { label: '팟', to: clamp(bet + potAfterCall) });
    return list;
  }, [legal, hand]);

  const [raiseTo, setRaiseTo] = useState(0);
  const minTo = legal?.minRaiseTo ?? 0;
  const maxTo = legal?.maxRaiseTo ?? 0;
  // 차례가 올 때마다 최소 레이즈로 초기화
  useEffect(() => {
    setRaiseTo(minTo);
  }, [minTo, maxTo, hand?.log.length]);

  const step = hand?.bb ?? 1;
  const raise = () => legal?.canRaise && act(raiseTo >= maxTo ? { type: 'allin' } : { type: 'raise', to: raiseTo });

  useHotkeys(
    {
      f: () => legal?.canFold && act({ type: 'fold' }),
      c: () => legal && act(legal.canCheck ? { type: 'check' } : { type: 'call' }),
      r: raise,
      a: () => legal?.canAllIn && act({ type: 'allin' }),
      ArrowRight: () => legal?.canRaise && setRaiseTo((x) => Math.min(x + step, maxTo)),
      ArrowLeft: () => legal?.canRaise && setRaiseTo((x) => Math.max(x - step, minTo)),
      ' ': () => (phase === 'handOver' ? nextHand() : phase === 'matchOver' ? (online ? nextHand() : newMatch()) : phase === 'idle' && !online ? newMatch() : undefined),
    },
    active,
  );

  if (phase === 'idle') {
    return (
      <div className="action-bar center">
        {online ? (
          <span className="muted">{online.status === 'waiting' ? '상대를 기다리는 중…' : online.error ?? '대기 중'}</span>
        ) : (
          <button className="btn primary big" onClick={() => newMatch()}>
            게임 시작 <kbd>Space</kbd>
          </button>
        )}
      </div>
    );
  }
  if (phase === 'matchOver' || phase === 'handOver') {
    const label = phase === 'matchOver' ? (online ? '재대결' : '새 게임') : '다음 핸드';
    const waitingOpp = online?.ready[0] && !online.ready[1];
    return (
      <div className="action-bar center">
        <button className="btn primary big" disabled={!!online?.ready[0]} onClick={() => (phase === 'handOver' || online ? nextHand() : newMatch())}>
          {label} <kbd>Space</kbd>
        </button>
        {waitingOpp && <span className="muted small">상대 준비 기다리는 중…</span>}
      </div>
    );
  }

  const disabled = !legal;
  const callLabel = legal?.canCheck ? '체크' : legal ? `콜 ${won(legal.callAmount)}` : '체크 / 콜';
  const allInCall = legal && !legal.canRaise && legal.canAllIn;

  return (
    <div className={`action-bar${disabled ? ' waiting' : ' your-turn'}`}>
      <div className="ab-buttons">
        <button className="btn fold" disabled={!legal?.canFold} onClick={() => act({ type: 'fold' })}>
          폴드 <kbd>F</kbd>
        </button>
        <button className="btn call" disabled={disabled} onClick={() => legal && act(legal.canCheck ? { type: 'check' } : { type: 'call' })}>
          {allInCall ? `올인 콜 ${won(legal.callAmount)}` : callLabel} <kbd>C</kbd>
        </button>
        <button className="btn raise" disabled={!legal?.canRaise} onClick={raise}>
          {legal?.canRaise ? `${legal.isBet ? '베팅' : '레이즈'} ${won(raiseTo)}` : '레이즈'} <kbd>R</kbd>
        </button>
        <button className="btn allin" disabled={!legal?.canRaise} onClick={() => act({ type: 'allin' })}>
          올인{legal?.canRaise ? ` ${won(maxTo)}` : ''} <kbd>A</kbd>
        </button>
      </div>
      <div className="ab-raise">
        <input
          type="range"
          aria-label="레이즈 금액"
          min={minTo}
          max={maxTo}
          step={1}
          value={raiseTo}
          disabled={!legal?.canRaise}
          onChange={(e) => {
            // BB 절반 단위로 맞추되, 최소·최대(올인)는 그대로
            const raw = Number(e.target.value);
            const snapped = raw >= maxTo || raw <= minTo ? raw : Math.round(raw / (step / 2)) * (step / 2);
            setRaiseTo(Math.min(Math.max(snapped, minTo), maxTo));
          }}
        />
        <div className="presets">
          {presets.map((p) => (
            <button key={p.label} className="chip-btn" disabled={!legal?.canRaise} onClick={() => setRaiseTo(p.to)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {disabled && <div className="ab-wait">{phase === 'ai' ? `${online ? online.opponent || '상대' : '컴퓨터'}가 생각 중…` : '진행 중…'}</div>}
    </div>
  );
}
