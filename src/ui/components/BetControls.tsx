import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Action, LegalActions, Street } from '../../engine/game';
import { won } from '../format';
import { useHotkeys } from '../hooks/useHotkeys';

// 행동 버튼 + 레이즈 금액 입력 + 프리셋 + 단축키 (F 폴드, C 체크/콜, R 레이즈, A 올인, ←/→ 금액)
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
  /** 행동이 바뀔 때마다 입력 금액을 초기화하는 키 */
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
    // 칩 모양 버튼 (D-054): ½팟·¾팟·팟·올인. 프리플랍 첫 레이즈는 금액 알약 하나를 앞에 더 둔다
    const list: { label: string; to: number; chip: 'half' | 'three' | 'pot' | 'allin' | null }[] = [];
    if (street === 'preflop' && bet === bb) list.push({ label: won(clamp(bb * 2.5)), to: clamp(bb * 2.5), chip: null });
    list.push(
      { label: '½팟', to: clamp(bet + potAfterCall / 2), chip: 'half' },
      { label: '¾팟', to: clamp(bet + potAfterCall * 0.75), chip: 'three' },
      { label: '팟', to: clamp(bet + potAfterCall), chip: 'pot' },
      { label: '올인', to: legal.maxRaiseTo!, chip: 'allin' },
    );
    return list;
  }, [legal, situation]);

  // 입력란 글자 그대로 두고(지우고 다시 쓰는 중간 값 허용), 범위 안의 정수일 때만 레이즈할 수 있다
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const minTo = legal?.minRaiseTo ?? 0;
  const maxTo = legal?.maxRaiseTo ?? 0;
  // 차례가 올 때마다 최소 레이즈로 초기화
  useEffect(() => {
    setDraft(String(minTo));
  }, [minTo, maxTo, situation?.key]);

  const raiseTo = Number(draft.replace(/[,\s]/g, ''));
  const valid = !!legal?.canRaise && draft.trim() !== '' && Number.isInteger(raiseTo) && raiseTo >= minTo && raiseTo <= maxTo;
  const step = situation?.bb ?? 1;
  const nudge = (d: number) => setDraft((x) => String(Math.min(Math.max((Number(x.replace(/[,\s]/g, '')) || minTo) + d, minTo), maxTo)));
  const raise = () => valid && onAct(raiseTo >= maxTo ? { type: 'allin' } : { type: 'raise', to: raiseTo });

  useHotkeys(
    {
      f: () => legal?.canFold && onAct({ type: 'fold' }),
      c: () => legal && onAct(legal.canCheck ? { type: 'check' } : { type: 'call' }),
      r: raise,
      a: () => legal?.canAllIn && onAct({ type: 'allin' }),
      ArrowRight: () => legal?.canRaise && nudge(step),
      ArrowLeft: () => legal?.canRaise && nudge(-step),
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
        <button className="btn raise" disabled={!valid} onClick={raise}>
          {legal?.canRaise ? `${legal.isBet ? '베팅' : '레이즈'}${valid ? ` ${won(raiseTo)}` : ''}` : '레이즈'} <kbd>R</kbd>
        </button>
        <button className="btn allin" disabled={!legal?.canRaise} onClick={() => onAct({ type: 'allin' })}>
          올인{legal?.canRaise ? ` ${won(maxTo)}` : ''} <kbd>A</kbd>
        </button>
      </div>
      <div className="ab-raise">
        <div className="raise-row">
          <label className="raise-input">
            <span>{legal?.isBet ? '베팅' : '레이즈'} 총액</span>
            <input
              ref={inputRef}
              type="number"
              inputMode="numeric"
              aria-label="레이즈 금액"
              min={minTo}
              max={maxTo}
              step={step}
              value={legal?.canRaise ? draft : ''}
              disabled={!legal?.canRaise}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') raise();
                else if (e.key === 'Escape') inputRef.current?.blur();
              }}
            />
          </label>
          <div className="presets">
            {presets.map((p) => (
              <button key={p.label} type="button" className={p.chip ? `chip-btn chip chip-${p.chip}` : 'chip-btn'} disabled={!legal?.canRaise} onClick={() => setDraft(String(p.to))} title={`${p.label} → ${won(p.to)}`}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {/* 레이즈할 수 없을 때도 줄 자리는 비워 둔다 — 차례마다 바 높이가 바뀌어 화면이 흔들리지 않게 (D-057) */}
        {legal?.canRaise ? (
          <div className={`raise-hint${valid ? '' : ' bad'}`}>
            {minTo < maxTo ? `${won(minTo)} ~ ${won(maxTo)}` : `${won(maxTo)}만 가능 (올인)`}
            {/* 최소 레이즈 = 지금 베팅 + 직전 인상폭 (두 배가 아니라 "올린 만큼 이상 더") */}
            {!legal.isBet && situation && minTo < maxTo && ` · 최소 = ${won(situation.maxBet)} + 직전 인상폭 ${won(minTo - situation.maxBet)}`}
            {valid && raiseTo >= maxTo && ' · 올인'}
          </div>
        ) : (
          <div className="raise-hint" aria-hidden style={{ visibility: 'hidden' }}>
            &nbsp;
          </div>
        )}
      </div>
      {disabled && waitingText && <div className="ab-wait">{waitingText}</div>}
    </div>
  );
}
