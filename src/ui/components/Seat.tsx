import { memo, type ReactNode, useEffect, useState } from 'react';
import { AnimatedNumber } from './AnimatedNumber';
import { Avatar, isBotName } from './Avatar';

// 좌석 공통 조각 (D-054): 원형 아바타 + 차례 시간 고리 + 이름·스택 명판 + 작은 칩 더미.
// 1대1(Table)과 다인원(MultiTable)이 같이 쓴다. 상태는 모르고 받은 값만 그린다.

/** 아바타를 감싸는 고리의 종류 */
export type SeatRing =
  /** 남은 시간 비율만큼 줄어든다 (온라인, 서버 마감 기준) */
  | { kind: 'timer'; fraction: number; sec: number }
  /** 제한 시간 없이 "생각 중" (컴퓨터 대전의 AI) */
  | { kind: 'thinking' }
  /** 내 차례 (제한 시간 없음) */
  | { kind: 'turn' }
  | null;

export const AVATAR_SIZE = 52;

/** 남은 시간 고리의 색: 절반 넘게 남으면 초록, 그다음 노랑, 마지막은 빨강 */
function ringColor(fraction: number): string {
  return fraction > 0.5 ? '#3ddc84' : fraction > 0.25 ? '#f5c542' : '#ff5a5a';
}

export function SeatAvatar({ name, me, ring, size = AVATAR_SIZE }: { name: string; me: boolean; ring: SeatRing; size?: number }) {
  const r = size / 2 + 4;
  const box = size + 12;
  const c = 2 * Math.PI * r;
  const bot = isBotName(name);
  return (
    <div className={`sv-avatar${me ? ' me' : ''}${bot ? ' bot' : ''}${ring ? ` ring-${ring.kind}` : ''}`} style={{ width: box, height: box }}>
      <Avatar name={name} bot={bot} size={size} className="sv-pic" />
      {ring?.kind === 'timer' && (
        <svg className="sv-timer" viewBox={`0 0 ${box} ${box}`} width={box} height={box} aria-hidden>
          <circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth="4" />
          <circle
            cx={box / 2}
            cy={box / 2}
            r={r}
            fill="none"
            stroke={ringColor(ring.fraction)}
            strokeWidth="4"
            strokeLinecap="round"
            transform={`rotate(-90 ${box / 2} ${box / 2})`}
            strokeDasharray={`${Math.max(0, Math.min(1, ring.fraction)) * c} ${c}`}
          />
        </svg>
      )}
      {ring?.kind === 'timer' && (
        <span className={`sv-sec${ring.sec <= 10 ? ' low' : ''}`} aria-label={`남은 시간 ${ring.sec}초`}>
          {ring.sec}
        </span>
      )}
      {ring?.kind === 'thinking' && <span className="sv-spin" aria-label="생각 중" />}
    </div>
  );
}

/** 금액이 블라인드의 몇 배인가에 따라 1~4단 칩 더미 */
export function chipTier(stack: number, bb: number): 0 | 1 | 2 | 3 | 4 {
  if (stack <= 0) return 0;
  const x = stack / Math.max(bb, 1);
  return x < 10 ? 1 : x < 30 ? 2 : x < 80 ? 3 : 4;
}

const TIER_COLORS = ['#c0392b', '#2563a8', '#2f8a3b', '#d4a62a'];

export const MiniChips = memo(function MiniChips({ tier }: { tier: number }) {
  if (tier <= 0) return null;
  return (
    <svg className="sv-chips" viewBox="0 0 18 18" width={18} height={18} aria-hidden>
      {Array.from({ length: tier }, (_, i) => {
        const cy = 14 - i * 3;
        return (
          <g key={i}>
            <ellipse cx="9" cy={cy} rx="7" ry="3" fill={TIER_COLORS[i % TIER_COLORS.length]} />
            <ellipse cx="9" cy={cy} rx="7" ry="3" fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="1" strokeDasharray="2 2" />
          </g>
        );
      })}
    </svg>
  );
});

/** 이름·스택 명판. hand: 지금 족보(있으면 한 줄 더) */
export function SeatPlate({ name, stack, bb, me, hand, extra }: { name: string; stack: number; bb: number; me: boolean; hand?: ReactNode; extra?: ReactNode }) {
  return (
    <div className={`sv-plate${me ? ' me' : ''}`}>
      <div className="sv-name" title={name}>
        {name}
      </div>
      <div className="sv-stack">
        <MiniChips tier={chipTier(stack, bb)} />
        <AnimatedNumber value={stack} />
      </div>
      {hand && <div className="sv-hand">{hand}</div>}
      {extra}
    </div>
  );
}

/** 서버 마감 시각까지 남은 ms (250ms마다 갱신) */
export function useTimeLeft(deadline: number | null): number {
  const [left, setLeft] = useState(() => (deadline ? deadline - Date.now() : 0));
  useEffect(() => {
    if (!deadline) return;
    setLeft(deadline - Date.now());
    const t = setInterval(() => setLeft(deadline - Date.now()), 250);
    return () => clearInterval(t);
  }, [deadline]);
  return deadline ? left : 0;
}
