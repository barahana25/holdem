import type { MCardLoc, MChipLoc } from '../director/multiVisual';
import { CARD, HERO_CARD_SCALE, type Pose } from './layout';

// 다인원 테이블 배치 (D-037): 1000×640 무대, 나(좌석 0)는 맨 아래 가운데, 나머지는 시계 방향(화면에서 왼쪽으로)으로 타원을 따라 둔다.

const CX = 500;
const CY = 318;
const RX = 432;
const RY = 258;

export const M_DECK = { x: 676, y: 392 };
const M_BURN = { x: 736, y: 396 };
const M_MUCK = { x: 322, y: 392 };
export const M_POT = { x: 500, y: 378 };

/** 좌석 패널 중심 */
export function seatPos(seat: number, n: number): { x: number; y: number } {
  const a = ((90 + (seat * 360) / n) * Math.PI) / 180;
  return { x: CX + RX * Math.cos(a), y: CY + RY * Math.sin(a) };
}

/** 좌석에서 테이블 중앙 쪽으로 t만큼 들어간 점 */
function inward(seat: number, n: number, t: number) {
  const p = seatPos(seat, n);
  return { x: p.x + (CX - p.x) * t, y: p.y + (CY - p.y) * t };
}

/** hero: 크게 그릴 내 좌석 (관전자는 null) */
/** twice: 런잇 트와이스 — 첫 보드를 위로 올리고 두 번째 보드를 그 아래에 */
export function multiCardPose(loc: MCardLoc, n: number, hero: number | null = 0, twice = false): Pose {
  switch (loc.at) {
    case 'deck':
      return { x: M_DECK.x, y: M_DECK.y, rotate: -6, scale: 0.9 };
    case 'hole': {
      if (loc.seat === 0 && hero === 0) return { x: 470 + loc.index * 64, y: 470, rotate: loc.index === 0 ? -5 : 5, scale: HERO_CARD_SCALE * 0.95 };
      const p = inward(loc.seat, n, 0.3);
      return { x: p.x + (loc.index - 0.5) * 30, y: p.y, rotate: loc.index === 0 ? -6 : 6, scale: 0.62 };
    }
    case 'board':
      return twice ? { x: 500 + (loc.index - 2) * 70, y: 248, rotate: 0, scale: 0.85 } : { x: 500 + (loc.index - 2) * 80, y: 290, rotate: 0, scale: 1 };
    case 'board2':
      // 런잇 트와이스 두 번째 보드: 첫 보드 아래 줄 (내 카드 위쪽까지)
      return { x: 500 + (loc.index - 2) * 70, y: 343, rotate: 0, scale: 0.85 };
    case 'burn':
      return { x: M_BURN.x + loc.index * 6, y: M_BURN.y - loc.index * 2, rotate: 84 + loc.index * 5, scale: 0.7 };
    case 'muck': {
      const j = [[-8, 4, -18], [6, -3, 12], [-2, 8, 28], [9, 2, -6]][loc.index % 4]!;
      return { x: M_MUCK.x + j[0]! + (loc.index % 5) * 3, y: M_MUCK.y + j[1]!, rotate: j[2]!, scale: 0.62 };
    }
  }
}

export function multiChipPos(loc: MChipLoc, n: number, hero: number | null = 0): { x: number; y: number } {
  if (loc === 'pot') return M_POT;
  const [kind, s] = loc.split(':') as ['seat' | 'bet', string];
  const seat = Number(s);
  if (kind === 'seat') return seatPos(seat, n);
  if (seat === 0 && hero === 0) return { x: 612, y: 418 };
  return inward(seat, n, 0.52);
}

/** 딜러 버튼: 좌석에서 안쪽으로, 옆으로 조금 비켜서 */
export function buttonPos(seat: number, n: number, hero: number | null = 0): { x: number; y: number } {
  if (seat === 0 && hero === 0) return { x: 392, y: 480 };
  const p = inward(seat, n, 0.36);
  const q = seatPos(seat, n);
  // 좌석→중앙 방향에 수직으로 34px
  const dx = CX - q.x;
  const dy = CY - q.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: p.x - (dy / len) * 34, y: p.y + (dx / len) * 34 };
}

export { CARD };
