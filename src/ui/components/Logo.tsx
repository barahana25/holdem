// 로고 마크 (D-054): 기울어진 카드 두 장 + 금색 칩. 외부 이미지 없이 SVG. favicon.svg도 같은 그림.

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo-mark" viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id="lg-chip" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f3d98a" />
          <stop offset="100%" stopColor="#c9962d" />
        </linearGradient>
      </defs>
      {/* 뒤 카드 (빨강 뒷면) */}
      <g transform="rotate(-14 30 30)">
        <rect x="14" y="8" width="30" height="42" rx="4" fill="#fdfcf8" stroke="#c9c5b9" strokeWidth="1" />
        <rect x="17" y="11" width="24" height="36" rx="2.5" fill="#861a2b" />
        <rect x="19" y="13" width="20" height="32" rx="1.5" fill="none" stroke="#e8c36a" strokeWidth="0.8" />
      </g>
      {/* 앞 카드 (스페이드 A) */}
      <g transform="rotate(8 36 32)">
        <rect x="22" y="10" width="30" height="42" rx="4" fill="#fdfcf8" stroke="#c9c5b9" strokeWidth="1" />
        <path transform="translate(37 30) scale(0.2) translate(-50 -50)" fill="#16181d" d="M50 3 C68 26 97 42 97 63 C97 78 86 87 73 87 C64 87 57 83 54 77 C55 87 59 93 68 98 L32 98 C41 93 45 87 46 77 C43 83 36 87 27 87 C14 87 3 78 3 63 C3 42 32 26 50 3 Z" />
        <text x="26" y="20" fontSize="8" fontWeight="800" fill="#16181d" fontFamily="Georgia, serif">
          A
        </text>
      </g>
      {/* 칩 */}
      <circle cx="18" cy="48" r="12" fill="url(#lg-chip)" stroke="#8a6a22" strokeWidth="1.2" />
      <circle cx="18" cy="48" r="9" fill="none" stroke="#fff6d6" strokeWidth="1.6" strokeDasharray="3.2 3.2" />
      <circle cx="18" cy="48" r="5" fill="#1a1405" />
      <text x="18" y="50.6" textAnchor="middle" fontSize="6.5" fontWeight="900" fill="#f3d98a" fontFamily="Georgia, serif">
        H
      </text>
    </svg>
  );
}
