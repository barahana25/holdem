import type { Seat } from '../../engine/game';
import type { CardLoc, ChipLoc } from '../director/visual';

// 테이블은 1000×640 가상 좌표로 그리고, 화면 폭에 맞춰 통째로 확대/축소한다.
// 모든 좌표는 요소의 "중심" 기준.

export const STAGE = { w: 1000, h: 640 } as const;
export const CARD = { w: 66, h: 92 } as const;
export const HERO_CARD_SCALE = 1.22;

export interface Pose {
  x: number;
  y: number;
  rotate: number;
  scale: number;
}

export const DECK_POS = { x: 800, y: 262 };
const BURN_POS = { x: 818, y: 352 };
const MUCK_POS = { x: 200, y: 288 };

export function cardPose(loc: CardLoc): Pose {
  switch (loc.at) {
    case 'deck':
      return { x: DECK_POS.x, y: DECK_POS.y, rotate: -6, scale: 1 };
    case 'hole':
      return loc.seat === 0
        ? { x: 466 + loc.index * 70, y: 446, rotate: loc.index === 0 ? -5 : 5, scale: HERO_CARD_SCALE }
        : { x: 474 + loc.index * 52, y: 150, rotate: loc.index === 0 ? 4 : -4, scale: 1 };
    case 'board':
      return { x: 500 + (loc.index - 2) * 80, y: 290, rotate: 0, scale: 1 };
    case 'burn':
      return { x: BURN_POS.x + loc.index * 7, y: BURN_POS.y - loc.index * 2, rotate: 84 + loc.index * 5, scale: 0.9 };
    case 'muck': {
      // 버림 더미: 살짝 흐트러진 모양
      const jitter = [[-8, 4, -18], [6, -3, 12], [-2, 8, 28], [9, 2, -6]][loc.index % 4]!;
      return { x: MUCK_POS.x + jitter[0]!, y: MUCK_POS.y + jitter[1]!, rotate: jitter[2]!, scale: 0.9 };
    }
  }
}

export const CHIP_POS: Record<ChipLoc, { x: number; y: number }> = {
  seat0: { x: 500, y: 600 },
  seat1: { x: 500, y: 38 },
  bet0: { x: 650, y: 398 },
  bet1: { x: 650, y: 188 },
  pot: { x: 500, y: 216 },
};

/** 좌석 블록(아바타 + 명판)의 중심 (D-054: 세로 배치라 1대1 상대 카드를 조금 내렸다) */
export const SEAT_PANEL = {
  0: { x: 500, y: 580 },
  1: { x: 500, y: 46 },
} as const satisfies Record<Seat, { x: number; y: number }>;

export const DEALER_BUTTON = {
  0: { x: 372, y: 470 },
  1: { x: 400, y: 150 },
} as const satisfies Record<Seat, { x: number; y: number }>;
