import { memo, useId } from 'react';
import { type Card, rankLabel, rankOf, suitOf } from '../../engine/cards';

// 카드 SVG (외부 이미지 없음). viewBox 100×140

const RED = '#c8102e';
const BLACK = '#16181d';

/** 수트 모양. 중심 (0,0), 크기 1 기준 */
export function SuitShape({ suit, x, y, size, flip = false }: { suit: number; x: number; y: number; size: number; flip?: boolean }) {
  const fill = suit === 1 || suit === 2 ? RED : BLACK;
  const t = `translate(${x} ${y}) scale(${size / 100})${flip ? ' rotate(180)' : ''} translate(-50 -50)`;
  switch (suit) {
    case 2: // ♥
      return <path transform={t} fill={fill} d="M50 92 C22 68 3 52 3 30 C3 14 15 4 29 4 C39 4 46 10 50 18 C54 10 61 4 71 4 C85 4 97 14 97 30 C97 52 78 68 50 92 Z" />;
    case 1: // ♦
      return <path transform={t} fill={fill} d="M50 2 L86 50 L50 98 L14 50 Z" />;
    case 3: // ♠
      return (
        <path
          transform={t}
          fill={fill}
          d="M50 3 C68 26 97 42 97 63 C97 78 86 87 73 87 C64 87 57 83 54 77 C55 87 59 93 68 98 L32 98 C41 93 45 87 46 77 C43 83 36 87 27 87 C14 87 3 78 3 63 C3 42 32 26 50 3 Z"
        />
      );
    default: // ♣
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

// 숫자 카드의 무늬 배치 [x, y] (아래쪽 절반은 뒤집어 그린다)
const L = 32, C = 50, R = 68;
const PIPS: Record<number, [number, number][]> = {
  2: [[C, 30], [C, 110]],
  3: [[C, 30], [C, 70], [C, 110]],
  4: [[L, 30], [R, 30], [L, 110], [R, 110]],
  5: [[L, 30], [R, 30], [C, 70], [L, 110], [R, 110]],
  6: [[L, 30], [R, 30], [L, 70], [R, 70], [L, 110], [R, 110]],
  7: [[L, 30], [R, 30], [C, 50], [L, 70], [R, 70], [L, 110], [R, 110]],
  8: [[L, 30], [R, 30], [C, 50], [L, 70], [R, 70], [C, 90], [L, 110], [R, 110]],
  9: [[L, 30], [R, 30], [L, 56.7], [R, 56.7], [C, 70], [L, 83.3], [R, 83.3], [L, 110], [R, 110]],
  10: [[L, 30], [R, 30], [C, 43], [L, 56.7], [R, 56.7], [L, 83.3], [R, 83.3], [C, 97], [L, 110], [R, 110]],
};

const FACE_TINT = ['#e7f1e4', '#fbe9e7', '#fbe9e7', '#e6ecf7'];

export const CardFace = memo(function CardFace({ card }: { card: Card }) {
  const rank = rankOf(card);
  const suit = suitOf(card);
  const label = rankLabel(rank);
  const color = suit === 1 || suit === 2 ? RED : BLACK;
  const value = rank + 2;

  let center;
  if (rank === 12) {
    center = <SuitShape suit={suit} x={50} y={70} size={46} />;
  } else if (rank >= 9) {
    // J·Q·K: 액자 + 큰 글자
    center = (
      <g>
        <rect x="21" y="19" width="58" height="102" rx="5" fill={FACE_TINT[suit]} stroke={color} strokeWidth="1.6" />
        <rect x="25" y="23" width="50" height="94" rx="3" fill="none" stroke={color} strokeWidth="0.6" opacity="0.6" />
        <text x="50" y="80" textAnchor="middle" fontSize="44" fontWeight="800" fill={color} fontFamily="Georgia, 'Times New Roman', serif">
          {label}
        </text>
        <SuitShape suit={suit} x={50} y={39} size={16} />
        <SuitShape suit={suit} x={50} y={101} size={16} flip />
      </g>
    );
  } else {
    center = (
      <g>
        {PIPS[value]!.map(([x, y], i) => (
          <SuitShape key={i} suit={suit} x={x} y={y} size={17} flip={y > 70} />
        ))}
      </g>
    );
  }

  const corner = (
    <g>
      <text x="11" y="21" textAnchor="middle" fontSize={label === '10' ? 15 : 18} fontWeight="800" fill={color} fontFamily="Georgia, 'Times New Roman', serif" letterSpacing={label === '10' ? -1.5 : 0}>
        {label}
      </text>
      <SuitShape suit={suit} x={11} y={31} size={11} />
    </g>
  );

  return (
    <svg viewBox="0 0 100 140" width="100%" height="100%" aria-label={`${label}${'♣♦♥♠'[suit]}`}>
      <rect x="1" y="1" width="98" height="138" rx="9" fill="#fdfcf8" stroke="#c9c5b9" strokeWidth="1.5" />
      {corner}
      <g transform="rotate(180 50 70)">{corner}</g>
      {center}
    </svg>
  );
});

/** 카드 뒷면 (D-054): 진홍 바탕에 격자 문양, 금색 이중 테두리, 가운데 스페이드 메달 + 로고 글자 */
export const CardBack = memo(function CardBack() {
  const id = `back-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 100 140" width="100%" height="100%" aria-label="카드 뒷면">
      <defs>
        <pattern id={id} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="10" height="10" fill="#861a2b" />
          <path d="M0 5 H10 M5 0 V10" stroke="#a52d3b" strokeWidth="1.2" />
          <circle cx="5" cy="5" r="1" fill="#c9a25a" fillOpacity="0.55" />
        </pattern>
        <radialGradient id={`${id}-g`} cx="50%" cy="45%" r="65%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.28" />
        </radialGradient>
      </defs>
      <rect x="1" y="1" width="98" height="138" rx="9" fill="#fdfcf8" stroke="#c9c5b9" strokeWidth="1.5" />
      <rect x="6" y="6" width="88" height="128" rx="6" fill={`url(#${id})`} />
      <rect x="6" y="6" width="88" height="128" rx="6" fill={`url(#${id}-g)`} />
      <rect x="6" y="6" width="88" height="128" rx="6" fill="none" stroke="#5c0f1a" strokeWidth="1.5" />
      <rect x="10" y="10" width="80" height="120" rx="4" fill="none" stroke="#e8c36a" strokeWidth="1" strokeOpacity="0.85" />
      <rect x="13" y="13" width="74" height="114" rx="3" fill="none" stroke="#e8c36a" strokeWidth="0.5" strokeOpacity="0.6" />
      {/* 네 귀퉁이 장식 */}
      {[
        [17, 17],
        [83, 17],
        [17, 123],
        [83, 123],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.6" fill="#e8c36a" fillOpacity="0.9" />
      ))}
      <ellipse cx="50" cy="70" rx="22" ry="29" fill="#6e1322" stroke="#e8c36a" strokeWidth="2" />
      <ellipse cx="50" cy="70" rx="18" ry="25" fill="none" stroke="#e8c36a" strokeWidth="0.6" strokeOpacity="0.7" strokeDasharray="2 2" />
      <path transform="translate(50 60) scale(0.26) translate(-50 -50)" fill="#e8c36a" d="M50 3 C68 26 97 42 97 63 C97 78 86 87 73 87 C64 87 57 83 54 77 C55 87 59 93 68 98 L32 98 C41 93 45 87 46 77 C43 83 36 87 27 87 C14 87 3 78 3 63 C3 42 32 26 50 3 Z" />
      <text x="50" y="88" textAnchor="middle" fontSize="9" fontWeight="800" fill="#e8c36a" letterSpacing="1.5" fontFamily="Georgia, serif">
        HL
      </text>
    </svg>
  );
});
