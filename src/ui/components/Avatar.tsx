import { memo } from 'react';

// 좌석 아바타 (D-054): 외부 이미지 없이 SVG로 직접 그린 8종(사람) + 3종(봇).
// 사람은 이름 해시로 고정 배정되어 같은 이름이면 언제나 같은 그림. viewBox 64×64, 원형.

export const AVATAR_COUNT = 8;
export const BOT_AVATAR_COUNT = 3;

/** 이름 → 0..n-1 (djb2) */
export function avatarIndex(name: string, n = AVATAR_COUNT): number {
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) | 0;
  return Math.abs(h) % n;
}

/** 수트 모양 (PlayingCard와 같은 경로, 색만 자유) — 중심 (0,0) 크기 size */
function Suit({ suit, x, y, size, fill }: { suit: 0 | 1 | 2 | 3; x: number; y: number; size: number; fill: string }) {
  const t = `translate(${x} ${y}) scale(${size / 100}) translate(-50 -50)`;
  switch (suit) {
    case 2:
      return <path transform={t} fill={fill} d="M50 92 C22 68 3 52 3 30 C3 14 15 4 29 4 C39 4 46 10 50 18 C54 10 61 4 71 4 C85 4 97 14 97 30 C97 52 78 68 50 92 Z" />;
    case 1:
      return <path transform={t} fill={fill} d="M50 2 L86 50 L50 98 L14 50 Z" />;
    case 3:
      return <path transform={t} fill={fill} d="M50 3 C68 26 97 42 97 63 C97 78 86 87 73 87 C64 87 57 83 54 77 C55 87 59 93 68 98 L32 98 C41 93 45 87 46 77 C43 83 36 87 27 87 C14 87 3 78 3 63 C3 42 32 26 50 3 Z" />;
    default:
      return (
        <g transform={t} fill={fill}>
          <circle cx="50" cy="28" r="22" />
          <circle cx="26" cy="58" r="22" />
          <circle cx="74" cy="58" r="22" />
          <path d="M46 50 L54 50 C55 76 60 90 70 98 L30 98 C40 90 45 76 46 50 Z" />
        </g>
      );
  }
}

/** 메달: 바탕색 원 + 테두리 + 수트 */
function Medal({ bg, ring, suit, fill }: { bg: string; ring: string; suit: 0 | 1 | 2 | 3; fill: string }) {
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill={bg} />
      <circle cx="32" cy="32" r="24" fill="none" stroke={ring} strokeWidth="1.6" opacity="0.75" />
      <circle cx="32" cy="32" r="21" fill="none" stroke={ring} strokeWidth="0.6" opacity="0.5" strokeDasharray="2 2.5" />
      <Suit suit={suit} x={32} y={33} size={30} fill={fill} />
    </g>
  );
}

function Fox() {
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill="#f1c27d" />
      <path d="M12 16 L24 28 L14 34 Z" fill="#e07b2a" />
      <path d="M52 16 L40 28 L50 34 Z" fill="#e07b2a" />
      <path d="M12 16 L22 27 L16 31 Z" fill="#f7d9c4" opacity="0.8" />
      <path d="M52 16 L42 27 L48 31 Z" fill="#f7d9c4" opacity="0.8" />
      <ellipse cx="32" cy="36" rx="18" ry="16" fill="#e07b2a" />
      <path d="M18 40 Q32 56 46 40 Q32 48 18 40 Z" fill="#fff5e8" />
      <circle cx="25" cy="34" r="2.4" fill="#2b1a0f" />
      <circle cx="39" cy="34" r="2.4" fill="#2b1a0f" />
      <ellipse cx="32" cy="43" rx="3" ry="2.2" fill="#2b1a0f" />
    </g>
  );
}

function Cat() {
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill="#cfd6e3" />
      <path d="M14 20 L22 32 L12 36 Z" fill="#6f7a8c" />
      <path d="M50 20 L42 32 L52 36 Z" fill="#6f7a8c" />
      <ellipse cx="32" cy="37" rx="18" ry="15" fill="#6f7a8c" />
      <circle cx="25" cy="35" r="2.6" fill="#f7e36b" />
      <circle cx="39" cy="35" r="2.6" fill="#f7e36b" />
      <circle cx="25" cy="35" r="1" fill="#1a1a1a" />
      <circle cx="39" cy="35" r="1" fill="#1a1a1a" />
      <path d="M30 42 L34 42 L32 45 Z" fill="#f29aa8" />
      <path d="M14 40 L26 42 M14 46 L26 44 M50 40 L38 42 M50 46 L38 44" stroke="#e8ecf3" strokeWidth="1.2" strokeLinecap="round" />
    </g>
  );
}

function Owl() {
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill="#8a5a3a" />
      <path d="M16 22 L22 14 L26 24 Z M48 22 L42 14 L38 24 Z" fill="#5a391f" />
      <ellipse cx="32" cy="38" rx="19" ry="17" fill="#5a391f" />
      <circle cx="24" cy="33" r="8" fill="#f6e7c8" />
      <circle cx="40" cy="33" r="8" fill="#f6e7c8" />
      <circle cx="24" cy="33" r="3.6" fill="#1f130a" />
      <circle cx="40" cy="33" r="3.6" fill="#1f130a" />
      <circle cx="25.2" cy="31.8" r="1" fill="#fff" />
      <circle cx="41.2" cy="31.8" r="1" fill="#fff" />
      <path d="M29 41 L35 41 L32 47 Z" fill="#e8a33c" />
      <path d="M22 50 Q32 58 42 50" stroke="#c78d5c" strokeWidth="1.5" fill="none" />
    </g>
  );
}

function Bear() {
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill="#b6c9a8" />
      <circle cx="16" cy="20" r="7" fill="#6e4a2e" />
      <circle cx="48" cy="20" r="7" fill="#6e4a2e" />
      <circle cx="16" cy="20" r="3.5" fill="#c8977a" />
      <circle cx="48" cy="20" r="3.5" fill="#c8977a" />
      <circle cx="32" cy="36" r="18" fill="#6e4a2e" />
      <ellipse cx="32" cy="43" rx="8" ry="6" fill="#c8977a" />
      <circle cx="25" cy="33" r="2.2" fill="#1f130a" />
      <circle cx="39" cy="33" r="2.2" fill="#1f130a" />
      <ellipse cx="32" cy="41" rx="3" ry="2" fill="#1f130a" />
    </g>
  );
}

/** 봇: 로봇 머리 (안테나·눈·입). variant로 색과 모양이 조금 다르다 */
function Robot({ variant }: { variant: number }) {
  const body = ['#6f8fb0', '#8a7bb3', '#6fa39a'][variant % 3]!;
  const dark = ['#2c3e55', '#3a2f55', '#2a4a45'][variant % 3]!;
  const eye = ['#8ff0ff', '#ffd166', '#c6ff8f'][variant % 3]!;
  return (
    <g>
      <circle cx="32" cy="32" r="30" fill={dark} />
      <line x1="32" y1="8" x2="32" y2="17" stroke={body} strokeWidth="2.5" />
      <circle cx="32" cy="7" r="3" fill={eye} />
      {variant === 1 ? <circle cx="32" cy="36" r="17" fill={body} /> : <rect x="15" y="19" width="34" height="32" rx={variant === 2 ? 12 : 6} fill={body} />}
      <rect x="20" y="28" width="24" height="11" rx="5" fill={dark} />
      <circle cx="26.5" cy="33.5" r="3" fill={eye} />
      <circle cx="37.5" cy="33.5" r="3" fill={eye} />
      <rect x="25" y="43" width="14" height="3" rx="1.5" fill={dark} />
      <rect x="11" y="30" width="4" height="9" rx="1.5" fill={body} />
      <rect x="49" y="30" width="4" height="9" rx="1.5" fill={body} />
    </g>
  );
}

const HUMAN = [
  () => <Medal bg="#15503a" ring="#e8c36a" suit={3} fill="#e8c36a" />,
  () => <Medal bg="#7a1f2e" ring="#ffd9dd" suit={2} fill="#fff1f2" />,
  () => <Medal bg="#1f3f7a" ring="#bcd6ff" suit={1} fill="#dbe9ff" />,
  () => <Medal bg="#1d6b63" ring="#c8fff6" suit={0} fill="#e9fffb" />,
  Fox,
  Cat,
  Owl,
  Bear,
];

/**
 * 아바타 그림. bot이면 로봇 3종, 아니면 이름 해시로 8종 중 하나.
 * 바깥 테두리(나 = 파랑)는 Seat 쪽 CSS가 그린다.
 */
export const Avatar = memo(function Avatar({ name, bot = false, size = 56, className }: { name: string; bot?: boolean; size?: number; className?: string }) {
  const Pic = bot ? () => <Robot variant={avatarIndex(name, BOT_AVATAR_COUNT)} /> : HUMAN[avatarIndex(name)]!;
  return (
    <svg className={className} viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <Pic />
    </svg>
  );
});

/** 봇 이름인가 (서버가 봇에 🤖를 붙인다) */
export const isBotName = (name: string) => name.startsWith('🤖');
