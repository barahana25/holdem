import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Action, LegalActions, Street } from '../../engine/game';
import { won } from '../format';
import { useHotkeys } from '../hooks/useHotkeys';

// 행동 버튼 + 레이즈 슬라이더 + 프리셋 + 단축키 (F 폴드, C 체크/콜, R 레이즈, A 올인, ←/→ 금액)
// 1대1(오프라인)과 온라인 방이 함께 쓴다. 상태는 모르고, 받은 값만 그린다.

export interface BetSituation {
  /** 내 이번 스트리트 베팅 */
  myBet: number;
  /** 이번 스트리트 최고 베팅 */
  maxBet: number;
  /** 모든 베팅을 포함한 팟 */
  potTotal: number;
  bb: number;
  street: Street;
  /** 행동이 바뀔 때마다 슬라이더를 초기화하는 키 */
  key: number;
}

export function BetControls({
  legal,
  situation,
  onAct,
  active,
  waitingText,
  extraKeys,
}: {
  legal: Omit<LegalActions, 'seat'> | null;
  situation: BetSituation | null;
  onAct: (a: Action) => void;
  /** 화면이 보일 때만 단축키를 받는다 */
  active: boolean;
  waitingText?: ReactNode;
  extraKeys?: Record<string, () => void>;
}) {
  const presets = useMemo(() => {
    if (!legal?.canRaise || !situation) return [];
    const { maxBet: bet, myBet, potTotal, bb, street } = situation;
    const potAfterCall = potTotal + (bet - myBet);
    const clamp = (x: number) => Math.min(Math.max(Math.round((x / bb) * 2) * (bb / 2), legal.minRaiseTo!), legal.maxRaiseTo!);
    const list: { label: string; to: number }[] = [];
    if (street === 'preflop' && bet === bb) list.push({ label: won(clamp(bb * 2.5)), to: clamp(bb * 2.5) });
    list.push({ label: '½팟', to: clamp(bet + potAfterCall / 2) }, { label: '¾팟', to: clamp(bet + potAfterCall * 0.75) }, { label: '팟', to: clamp(bet + potAfterCall) });
    return list;
  }, [legal, situation]);

  const [raiseTo, setRaiseTo] = useState(0);
  const minTo = legal?.minRaiseTo ?? 0;
  const maxTo = legal?.maxRaiseTo ?? 0;
  // 차례가 올 때마다 최소 레이즈로 초기화
  useEffect(() => {
    setRaiseTo(minTo);
  }, [minTo, maxTo, situation?.key]);

  const step = situation?.bb ?? 1;
  const raise = () => legal?.canRaise && onAct(raiseTo >= maxTo ? { type: 'allin' } : { type: 'raise', to: raiseTo });

  useHotkeys(
    {
      f: () => legal?.canFold && onAct({ type: 'fold' }),
      c: () => legal && onAct(legal.canCheck ? { type: 'check' } : { type: 'call' }),
      r: raise,
      a: () => legal?.canAllIn && onAct({ type: 'allin' }),
      ArrowRight: () => legal?.canRaise && setRaiseTo((x) => Math.min(x + step, maxTo)),
      ArrowLeft: () => legal?.canRaise && setRaiseTo((x) => Math.max(x - step, minTo)),
      ...extraKeys,
    },
    active,
  );

  const disabled = !legal;
  const callLabel = legal?.canCheck ? '체크' : legal ? `콜 ${won(legal.callAmount)}` : '체크 / 콜';
  const allInCall = legal && !legal.canRaise && legal.canAllIn;

  return (
    <div className={`action-bar${disabled ? ' waiting' : ' your-turn'}`}>
      <div className="ab-buttons">
        <button className="btn fold" disabled={!legal?.canFold} onClick={() => onAct({ type: 'fold' })}>
          폴드 <kbd>F</kbd>
        </button>
        <button className="btn call" disabled={disabled} onClick={() => legal && onAct(legal.canCheck ? { type: 'check' } : { type: 'call' })}>
          {allInCall ? `올인 콜 ${won(legal.callAmount)}` : callLabel} <kbd>C</kbd>
        </button>
        <button className="btn raise" disabled={!legal?.canRaise} onClick={raise}>
          {legal?.canRaise ? `${legal.isBet ? '베팅' : '레이즈'} ${won(raiseTo)}` : '레이즈'} <kbd>R</kbd>
        </button>
        <button className="btn allin" disabled={!legal?.canRaise} onClick={() => onAct({ type: 'allin' })}>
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
      {disabled && waitingText && <div className="ab-wait">{waitingText}</div>}
    </div>
  );
}
