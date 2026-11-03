// 카드 = rank * 4 + suit (0..51), D-003
// rank: 0=2, 1=3, …, 8=T, 9=J, 10=Q, 11=K, 12=A
// suit: 0=♣(c), 1=♦(d), 2=♥(h), 3=♠(s)
export type Card = number;

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'] as const;

export const RANK_A = 12;

export const rankOf = (card: Card): number => card >> 2;
export const suitOf = (card: Card): number => card & 3;
export const makeCard = (rank: number, suit: number): Card => rank * 4 + suit;

/** 화면 표시용 랭크 이름 (T는 10으로) */
export function rankLabel(rank: number): string {
  return rank === 8 ? '10' : RANK_CHARS[rank]!;
}

const SYMBOL_TO_SUIT: Record<string, number> = { '♣': 0, '♦': 1, '♥': 2, '♠': 3 };

function parseSuit(ch: string): number {
  const lower = SUIT_CHARS.indexOf(ch.toLowerCase());
  if (lower >= 0) return lower;
  const sym = SYMBOL_TO_SUIT[ch];
  if (sym !== undefined) return sym;
  throw new Error(`알 수 없는 수트: ${ch}`);
}

function parseRank(text: string): number {
  if (text === '10') return 8;
  const r = RANK_CHARS.indexOf(text.toUpperCase());
  if (r < 0) throw new Error(`알 수 없는 랭크: ${text}`);
  return r;
}

const CARD_PATTERN = /(10|[2-9TJQKA])([cdhs♣♦♥♠])/gi;

/** "As", "10h", "A♠" 형식의 카드 한 장 */
export function parseCard(text: string): Card {
  const m = /^(10|[2-9TJQKA])([cdhs♣♦♥♠])$/i.exec(text.trim());
  if (!m) throw new Error(`카드 형식이 아님: "${text}"`);
  return makeCard(parseRank(m[1]!), parseSuit(m[2]!));
}

/** "As Kd 9h", "AsKd9h", "A♠, K♦" 모두 허용. 중복 카드는 오류 */
export function parseCards(text: string): Card[] {
  const stripped = text.replace(CARD_PATTERN, '').replace(/[\s,]/g, '');
  if (stripped.length > 0) throw new Error(`카드로 읽을 수 없는 부분: "${stripped}"`);
  const cards = [...text.matchAll(CARD_PATTERN)].map((m) => makeCard(parseRank(m[1]!), parseSuit(m[2]!)));
  if (new Set(cards).size !== cards.length) throw new Error(`중복 카드: "${text}"`);
  return cards;
}

/** 저장용 표기 "As" */
export function cardToString(card: Card): string {
  return RANK_CHARS[rankOf(card)]! + SUIT_CHARS[suitOf(card)]!;
}

/** 화면용 표기 "A♠", "10♥" */
export function formatCard(card: Card): string {
  return rankLabel(rankOf(card)) + SUIT_SYMBOLS[suitOf(card)]!;
}

export function formatCards(cards: readonly Card[]): string {
  return cards.map(formatCard).join(' ');
}
