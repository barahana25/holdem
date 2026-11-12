import { type Card, formatCard } from '../../engine/cards';
import type { MEvent, MHandResult, Street } from '../../engine/multi';
import { HIDDEN_CARD } from '../../online/protocol';
import { type SoundName, voiceFor } from '../sound/sounds';
import { relabelAllIn, runoutStart } from './visual';

// 다인원 연출 감독 (D-037): 1대1 연출(visual.ts)과 같은 방식 — 엔진 이벤트를 한 단계씩 화면 상태에 반영하는 순수 함수.
// 좌석은 "나 = 0"으로 회전된 번호. 남의 홀카드는 가려진 값(HIDDEN_CARD)으로 오고 쇼다운에서 실제 카드로 바뀐다.

export type MCardLoc =
  | { at: 'deck' }
  | { at: 'hole'; seat: number; index: 0 | 1 }
  | { at: 'board'; index: number }
  | { at: 'burn'; index: number }
  | { at: 'muck'; index: number };

export interface MVCard {
  id: string;
  card: Card;
  loc: MCardLoc;
  faceUp: boolean;
  highlight: boolean;
  dim: boolean;
  z: number;
}

/** 칩 위치: 'seat:3', 'bet:3', 'pot' */
export type MChipLoc = `seat:${number}` | `bet:${number}` | 'pot';

export interface MVChips {
  id: string;
  amount: number;
  from: MChipLoc;
  loc: MChipLoc;
}

export interface MBadge {
  text: string;
  kind: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'blind' | 'win' | 'allin' | 'out' | 'gift';
}

/** target: 행동의 상대 좌석 (칩 선물의 받는 사람) */
export type MLogEntry = { kind: 'street'; text: string } | { kind: 'act'; seat: number; text: string; tone: MBadge['kind']; target?: number };

export interface MVisualState {
  n: number;
  handNo: number;
  button: number | null;
  sb: number;
  bb: number;
  level: number;
  stacks: number[];
  bets: number[];
  pot: number;
  /** 메인·사이드 팟 금액 (2개 이상이면 사이드 팟 표시) */
  pots: number[];
  cards: MVCard[];
  chips: MVChips[];
  badges: (MBadge | null)[];
  street: Street;
  board: Card[];
  inHand: boolean[];
  folded: boolean[];
  /** 탈락·퇴장 */
  out: boolean[];
  /** 쇼다운에서 공개된 좌석의 족보 점수 */
  shownScores: (number | null)[];
  result: MHandResult | null;
  matchWinner: number | null;
  shuffling: boolean;
  log: MLogEntry[];
  seq: number;
  /** 이번 핸드에 올인한 좌석 (D-054) */
  allIn: boolean[];
  /** 시작 칩 — 큰 승리 판정 기준 */
  startStack: number;
  /** 방금 팟을 가져간 좌석 (승리 연출). big = 혼자 가져간 팟이 시작 칩의 절반 이상 또는 올인 쇼다운 */
  lastWin: { seats: number[]; amount: number; big: boolean; seq: number } | null;
}

export type MVisualStep =
  | { kind: 'engine'; event: MEvent }
  | { kind: 'shuffle' }
  | { kind: 'cleanup' }
  | { kind: 'revealMine' }
  | { kind: 'revealBoard'; count: number }
  /** 핸드가 끝난 뒤 누군가 카드를 보여줌 (D-040) */
  | { kind: 'show'; seat: number; cards: Card[] }
  /** 올인 런아웃 (D-054): 남은 보드를 깔기 전에 쇼다운에 나올 카드를 미리 공개 */
  | { kind: 'revealAll'; hands: { seat: number; hole: Card[] }[] }
  /** 올인 런아웃: 보드 한 장을 천천히 */
  | { kind: 'revealOne'; index: number };

export function initialMultiVisual(n: number, stacks: number[] = Array(n).fill(0)): MVisualState {
  return {
    n, handNo: 0, button: null, sb: 0, bb: 0, level: 0,
    stacks: stacks.slice(), bets: Array(n).fill(0), pot: 0, pots: [],
    cards: [], chips: [], badges: Array(n).fill(null),
    street: 'preflop', board: [],
    inHand: Array(n).fill(false), folded: Array(n).fill(false), out: Array(n).fill(false),
    shownScores: Array(n).fill(null), result: null, matchWinner: null,
    shuffling: false, log: [], seq: 0,
    allIn: Array(n).fill(false), startStack: Math.max(0, ...stacks), lastWin: null,
  };
}

/** 이벤트 → 연출 단계. 내 카드 2장이 놓이면(마지막 홀카드 뒤) 내 카드를 뒤집는다 (관전자는 내 카드가 없다) */
export function expandMultiEvents(events: readonly MEvent[], opts: { spectator?: boolean } = {}): MVisualStep[] {
  const steps: MVisualStep[] = [];
  // 올인 런아웃(D-054): 쇼다운에 공개될 카드(서버가 보낸 것만)를 먼저 뒤집고, 남은 보드는 한 장씩 천천히
  const runout = runoutStart(events);
  const sd = events.find((e) => e.t === 'showdown');
  events.forEach((e, i) => {
    if (i === runout && sd && sd.t === 'showdown') steps.push({ kind: 'revealAll', hands: sd.hands.map((h) => ({ seat: h.seat, hole: h.hole })) });
    steps.push({ kind: 'engine', event: e });
    if (!opts.spectator && e.t === 'hole' && e.seat === 0 && e.index === 1) steps.push({ kind: 'revealMine' });
    if (e.t === 'street') {
      if (runout >= 0 && i >= runout) {
        const start = e.board.length - e.cards.length;
        e.cards.forEach((_, k) => steps.push({ kind: 'revealOne', index: start + k }));
      } else steps.push({ kind: 'revealBoard', count: e.cards.length });
    }
  });
  return steps;
}

const BASE_MS: Record<string, number> = {
  shuffle: 800, cleanup: 600, revealMine: 380, handStart: 600, blind: 320, hole: 90,
  action: 480, fold: 520, betReturned: 420, collect: 480, burn: 200, street: 280,
  showdown: 1500, award: 1200, handEnd: 150, playerOut: 300, matchEnd: 0, donate: 900,
};

/** next: 단계를 반영한 뒤 상태 (큰 승리면 award를 더 길게) */
export function multiStepDuration(step: MVisualStep, next?: MVisualState): number {
  if (step.kind === 'engine') {
    const e = step.event;
    if (e.t === 'action' && e.kind === 'fold') return BASE_MS.fold!;
    if (e.t === 'street') return BASE_MS.street! + 110 * e.cards.length;
    if (e.t === 'award' && next?.lastWin?.big) return BASE_MS.award! + 1100;
    return BASE_MS[e.t] ?? 300;
  }
  if (step.kind === 'revealBoard') return 400 + 130 * (step.count - 1);
  if (step.kind === 'show' || step.kind === 'revealAll') return 500;
  if (step.kind === 'revealOne') return step.index < 3 ? 700 : 950;
  return BASE_MS[step.kind]!;
}

const KIND: Record<string, string> = { fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈' };
const STREET_TEXT: Record<Street, string> = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운' };
const won = (x: number) => x.toLocaleString();

/** 이전 단계에서 도착한 칩 정리: 좌석에 도착한 묶음은 스택에 흡수, 팟의 묶음은 하나로 */
function settleChips(chips: MVChips[], seq: number): MVChips[] {
  const kept = chips.filter((c) => !c.loc.startsWith('seat:'));
  const inPot = kept.filter((c) => c.loc === 'pot');
  if (inPot.length <= 1) return kept;
  return [...kept.filter((c) => c.loc !== 'pot'), { id: `pot-${seq}`, amount: inPot.reduce((s, c) => s + c.amount, 0), from: 'pot', loc: 'pot' }];
}

export function applyMultiStep(prev: MVisualState, step: MVisualStep): MVisualState {
  const v: MVisualState = {
    ...prev,
    seq: prev.seq + 1,
    stacks: prev.stacks.slice(),
    bets: prev.bets.slice(),
    badges: prev.badges.slice(),
    folded: prev.folded.slice(),
    out: prev.out.slice(),
    allIn: prev.allIn.slice(),
    chips: settleChips(prev.chips, prev.seq),
  };
  const id = (p: string) => `${p}-${v.seq}`;
  switch (step.kind) {
    case 'shuffle':
      v.shuffling = true;
      return v;
    case 'cleanup':
      v.cards = v.cards.map((c) => ({ ...c, loc: { at: 'deck' }, faceUp: false, highlight: false, dim: false }));
      v.chips = [];
      v.badges = v.badges.map((b) => (b?.kind === 'out' ? b : null));
      v.result = null;
      v.shownScores = v.shownScores.map(() => null);
      v.lastWin = null;
      v.allIn = v.allIn.map(() => false);
      return v;
    case 'revealMine':
      v.cards = v.cards.map((c) => (c.loc.at === 'hole' && c.loc.seat === 0 ? { ...c, faceUp: true } : c));
      return v;
    case 'revealBoard': {
      const from = v.board.length - step.count;
      v.cards = v.cards.map((c) => (c.loc.at === 'board' && c.loc.index >= from ? { ...c, faceUp: true } : c));
      return v;
    }
    case 'revealOne':
      v.cards = v.cards.map((c) => (c.loc.at === 'board' && c.loc.index === step.index ? { ...c, faceUp: true } : c));
      return v;
    case 'revealAll': {
      const hands = new Map(step.hands.map((h) => [h.seat, h.hole]));
      v.cards = v.cards.map((c) => {
        if (c.loc.at !== 'hole') return c;
        const hole = hands.get(c.loc.seat);
        if (!hole) return c;
        return { ...c, card: c.card === HIDDEN_CARD ? hole[c.loc.index] ?? c.card : c.card, faceUp: true };
      });
      return v;
    }
    case 'show': {
      // 가려진 홀카드를 실제 카드로 바꾸고 뒤집는다 (버림 더미에 간 카드는 그대로)
      v.cards = v.cards.map((c) =>
        c.loc.at === 'hole' && c.loc.seat === step.seat ? { ...c, card: c.card === HIDDEN_CARD ? step.cards[c.loc.index] ?? c.card : c.card, faceUp: true, dim: false } : c,
      );
      v.badges[step.seat] = { text: '🃏 공개', kind: 'check' };
      return v;
    }
    case 'engine':
      return applyEvent(v, step.event, id);
  }
}

function applyEvent(v: MVisualState, e: MEvent, id: (p: string) => string): MVisualState {
  const seatLoc = (s: number): MChipLoc => `seat:${s}`;
  const betLoc = (s: number): MChipLoc => `bet:${s}`;
  switch (e.t) {
    case 'handStart':
      return {
        ...v,
        handNo: e.handNo, button: e.button, sb: e.sb, bb: e.bb, level: e.level,
        stacks: e.stacks.slice(), bets: Array(v.n).fill(0), pot: 0, pots: [],
        cards: [], chips: [], badges: v.out.map((o) => (o ? { text: '탈락', kind: 'out' as const } : null)),
        street: 'preflop', board: [], inHand: e.inHand.slice(), folded: Array(v.n).fill(false),
        shownScores: Array(v.n).fill(null), result: null, shuffling: false,
        log: [{ kind: 'street', text: `핸드 #${e.handNo} · 블라인드 ${won(e.sb)}/${won(e.bb)}` }],
        allIn: Array(v.n).fill(false), lastWin: null, startStack: v.startStack || Math.max(0, ...e.stacks),
      };
    case 'blind':
      v.stacks[e.seat]! -= e.amount;
      v.bets[e.seat]! += e.amount;
      if (e.allIn) v.allIn[e.seat] = true;
      v.chips = [...v.chips, { id: id('blind'), amount: e.amount, from: seatLoc(e.seat), loc: betLoc(e.seat) }];
      v.badges[e.seat] = { text: `${e.kind.toUpperCase()} ${won(e.amount)}`, kind: 'blind' };
      v.log = [...v.log, { kind: 'act', seat: e.seat, text: `${e.kind === 'sb' ? '스몰' : '빅'} 블라인드 ${won(e.amount)}${e.allIn ? ' (올인)' : ''}`, tone: 'blind' }];
      return v;
    case 'hole':
      v.cards = [...v.cards, { id: `h${e.seat}-${e.index}`, card: e.card, loc: { at: 'hole', seat: e.seat, index: e.index }, faceUp: false, highlight: false, dim: false, z: v.cards.length }];
      return v;
    case 'action': {
      v.stacks[e.seat]! -= e.amount;
      v.bets[e.seat] = e.to;
      if (e.allIn) v.allIn[e.seat] = true;
      if (e.amount > 0) v.chips = [...v.chips, { id: id('bet'), amount: e.amount, from: seatLoc(e.seat), loc: betLoc(e.seat) }];
      const badge: MBadge = e.allIn
        ? { text: `올인 ${won(e.to)}`, kind: 'allin' }
        : { text: e.kind === 'bet' || e.kind === 'raise' ? `${KIND[e.kind]} ${won(e.to)}` : e.kind === 'call' ? `콜 ${won(e.amount)}` : KIND[e.kind]!, kind: e.kind };
      v.badges[e.seat] = badge;
      v.log = [...v.log, { kind: 'act', seat: e.seat, text: badge.text, tone: badge.kind }];
      if (e.kind === 'fold') {
        v.folded[e.seat] = true;
        let k = v.cards.filter((c) => c.loc.at === 'muck').length;
        v.cards = v.cards.map((c) => (c.loc.at === 'hole' && c.loc.seat === e.seat ? { ...c, loc: { at: 'muck', index: k++ }, faceUp: false, z: 100 + k } : c));
      }
      return v;
    }
    case 'betReturned': {
      v.stacks[e.seat]! += e.amount;
      v.bets[e.seat]! -= e.amount;
      const bet = betLoc(e.seat);
      v.chips = [
        ...v.chips.filter((c) => c.loc !== bet),
        ...(v.bets[e.seat]! > 0 ? [{ id: id('kept'), amount: v.bets[e.seat]!, from: bet, loc: bet }] : []),
        { id: id('ret'), amount: e.amount, from: bet, loc: seatLoc(e.seat) },
      ];
      // 다 접어서 돌려받은 경우는 그대로 둔다 — 상대가 올인으로 받아서 남은 초과분일 때만
      if (v.inHand.some((on, s) => on && s !== e.seat && !v.folded[s])) relabelAllIn(v, e.seat, v.bets[e.seat]!);
      return v;
    }
    case 'collect':
      v.chips = v.chips.map((c) => (c.loc.startsWith('bet:') ? { ...c, loc: 'pot' } : c));
      v.pot = e.pot;
      v.pots = e.pots.slice();
      v.bets = v.bets.map(() => 0);
      return v;
    case 'burn': {
      const k = v.cards.filter((c) => c.loc.at === 'burn').length;
      v.cards = [...v.cards, { id: `b${k}`, card: e.card, loc: { at: 'burn', index: k }, faceUp: false, highlight: false, dim: false, z: 50 + k }];
      return v;
    }
    case 'street': {
      const start = e.board.length - e.cards.length;
      v.cards = [
        ...v.cards,
        ...e.cards.map((card, i) => ({ id: `c${start + i}`, card, loc: { at: 'board', index: start + i } as MCardLoc, faceUp: false, highlight: false, dim: false, z: 20 + start + i })),
      ];
      v.board = e.board.slice();
      v.street = e.street;
      v.badges = v.badges.map((b) => (b?.kind === 'out' || b?.kind === 'fold' || b?.kind === 'allin' ? b : null));
      v.log = [...v.log, { kind: 'street', text: `${STREET_TEXT[e.street]} · ${e.cards.map(formatCard).join(' ')}` }];
      return v;
    }
    case 'showdown': {
      // 가려진 카드를 실제 카드로 바꾸고 뒤집는다. 가장 강한 손의 5장을 강조
      const best = Math.max(...e.hands.map((h) => h.score));
      const winners = e.hands.filter((h) => h.score === best);
      const hl = new Set(winners.flatMap((h) => h.bestFive));
      const shown = new Map(e.hands.map((h) => [h.seat, h]));
      v.cards = v.cards.map((c) => {
        if (c.loc.at === 'hole') {
          const h = shown.get(c.loc.seat);
          if (!h) return c;
          const card = c.card === HIDDEN_CARD ? h.hole[c.loc.index]! : c.card;
          const isWinner = winners.some((w) => w.seat === h.seat);
          return { ...c, card, faceUp: true, highlight: isWinner && hl.has(card), dim: !(isWinner && hl.has(card)) };
        }
        if (c.loc.at === 'board') return { ...c, highlight: hl.has(c.card), dim: !hl.has(c.card) };
        return c;
      });
      v.shownScores = v.shownScores.map((_, s) => shown.get(s)?.score ?? null);
      v.street = 'showdown';
      return v;
    }
    case 'award': {
      const others = v.chips.filter((c) => c.loc !== 'pot');
      const flights: MVChips[] = e.won.flatMap((w, s) => (w > 0 ? [{ id: id(`win${s}`), amount: w, from: 'pot' as MChipLoc, loc: seatLoc(s) }] : []));
      v.chips = [...others, ...flights];
      v.stacks = e.stacks.slice();
      v.pot = 0;
      v.pots = [];
      // 승리 연출 (D-054)
      const winSeats = e.won.flatMap((w, s) => (w > 0 ? [s] : []));
      const amount = Math.max(0, ...e.won);
      v.lastWin = { seats: winSeats, amount, big: winSeats.length === 1 && (amount >= v.startStack / 2 || (v.street === 'showdown' && v.allIn.some(Boolean))), seq: v.seq };
      e.won.forEach((w, s) => {
        if (w > 0) v.badges[s] = { text: `+${won(w)}`, kind: 'win' };
      });
      e.pots.forEach((p, i) => {
        const who = p.winners;
        const label = e.pots.length > 1 ? (i === 0 ? '메인 ' : '사이드 ') : '';
        v.log = [...v.log, who.length === 1 ? { kind: 'act', seat: who[0]!, text: `${label}팟 ${won(p.amount)} 획득`, tone: 'win' } : { kind: 'street', text: `${label}팟 ${won(p.amount)} ${who.length}명이 나눔` }];
      });
      return v;
    }
    case 'handEnd':
      v.result = e.result;
      return v;
    case 'playerOut':
      v.out[e.seat] = true;
      v.badges[e.seat] = { text: e.reason === 'left' ? '퇴장' : '탈락', kind: 'out' };
      v.log = [...v.log, { kind: 'act', seat: e.seat, text: e.reason === 'left' ? '나감' : '탈락', tone: 'out' }];
      return v;
    case 'matchEnd':
      v.matchWinner = e.winner;
      return v;
    case 'donate':
      // 칩 선물 (D-041): 준 사람 자리에서 받는 사람 자리로 칩이 날아간다
      v.stacks = e.stacks.slice();
      if (v.out[e.to] && e.stacks[e.to]! > 0) v.out[e.to] = false; // 탈락자에게 주면 다음 핸드부터 복귀
      v.chips = [...v.chips, { id: id('gift'), amount: e.amount, from: seatLoc(e.from), loc: seatLoc(e.to) }];
      v.badges[e.to] = { text: `💸 +${won(e.amount)}`, kind: 'gift' };
      v.log = [...v.log, { kind: 'act', seat: e.from, text: `💸 ${won(e.amount)} 선물 →`, tone: 'gift', target: e.to }];
      return v;
  }
}

/** 다인원 연출 단계 → 효과음 (1대1의 soundsForStep과 같은 이름을 쓴다) */
export function multiSoundsForStep(step: MVisualStep, prev: MVisualState): SoundName[] {
  switch (step.kind) {
    case 'shuffle':
      return ['shuffle'];
    case 'cleanup':
      return prev.cards.length ? ['swish'] : [];
    case 'revealMine':
    case 'revealBoard':
    case 'revealOne':
    case 'revealAll':
    case 'show':
      return ['flip'];
    case 'engine': {
      const e = step.event;
      switch (e.t) {
        case 'handStart':
          return prev.handNo > 0 && e.level > prev.level ? ['levelUp'] : [];
        case 'hole':
          return e.seat === 0 ? ['deal'] : [];
        case 'blind':
          return ['chip'];
        case 'action': {
          const say = voiceFor(e.kind, e.allIn && e.amount > 0);
          return e.allIn && e.amount > 0 ? ['allin', say] : e.kind === 'fold' ? ['swish', say] : e.kind === 'check' ? ['check', say] : ['chip', say];
        }
        case 'collect':
          return prev.bets.some((b) => b > 0) ? ['collect'] : [];
        case 'donate':
          return ['chip'];
        case 'showdown':
          return ['flip'];
        case 'award':
          return ['award', e.won[0]! > 0 ? (e.won.filter((w) => w > 0).length > 1 ? 'split' : 'win') : 'lose'];
        case 'matchEnd':
          return [e.winner === 0 ? 'matchWin' : 'matchLose'];
        default:
          return [];
      }
    }
  }
}
