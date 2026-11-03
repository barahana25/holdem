import { type Card, formatCard } from '../../engine/cards';
import type { ActionKind, GameEvent, HandResult, Pair, Seat, Street } from '../../engine/game';

// 연출 감독 (D-018)
// 엔진은 다음 상태를 즉시 계산하지만, 화면은 이벤트를 한 단계씩 따라간다.
// VisualState = "지금 화면에 보이는 것". applyStep은 순수 함수라 Node에서 테스트할 수 있다.

export type CardLoc =
  | { at: 'deck' }
  | { at: 'hole'; seat: Seat; index: 0 | 1 }
  | { at: 'board'; index: number }
  | { at: 'burn'; index: number }
  | { at: 'muck'; index: number };

export interface VCard {
  id: string;
  card: Card;
  loc: CardLoc;
  faceUp: boolean;
  highlight: boolean;
  dim: boolean;
  /** 겹칠 때 위에 그릴 순서 */
  z: number;
}

export type ChipLoc = 'seat0' | 'seat1' | 'bet0' | 'bet1' | 'pot';

/** 날아가는(또는 놓여 있는) 칩 묶음. from에서 나타나 loc로 이동한다 */
export interface VChips {
  id: string;
  amount: number;
  from: ChipLoc;
  loc: ChipLoc;
}

export interface SeatBadge {
  text: string;
  kind: ActionKind | 'blind' | 'win' | 'allin';
}

/** 화면에 보이는 순서대로 쌓이는 행동 로그 (현재 핸드) */
export type LogEntry = { kind: 'street'; text: string } | { kind: 'act'; seat: Seat; text: string; tone: SeatBadge['kind'] };

export interface VisualState {
  handNo: number;
  dealer: Seat | null;
  sb: number;
  bb: number;
  level: number;
  stacks: Pair<number>;
  bets: Pair<number>;
  pot: number;
  cards: VCard[];
  chips: VChips[];
  badges: Pair<SeatBadge | null>;
  street: Street;
  board: Card[];
  showdown: { scores: Pair<number>; bestFive: Pair<Card[]> } | null;
  result: HandResult | null;
  matchWinner: Seat | null;
  shuffling: boolean;
  log: LogEntry[];
  seq: number;
}

export type VisualStep =
  | { kind: 'engine'; event: GameEvent }
  | { kind: 'shuffle' }
  | { kind: 'cleanup' }
  | { kind: 'revealHole'; seat: Seat }
  | { kind: 'revealBoard'; count: number };

export function initialVisual(stacks: Pair<number> = [0, 0]): VisualState {
  return {
    handNo: 0, dealer: null, sb: 0, bb: 0, level: 0,
    stacks, bets: [0, 0], pot: 0,
    cards: [], chips: [], badges: [null, null],
    street: 'preflop', board: [],
    showdown: null, result: null, matchWinner: null,
    shuffling: false, log: [], seq: 0,
  };
}

/**
 * 엔진 이벤트를 연출 단계로 펼친다
 * - 홀카드 4장이 모두 놓이면 내 카드를 뒤집는다 (관전 모드면 상대 카드도)
 * - 보드 카드는 뒷면으로 놓은 뒤 뒤집는다
 */
export function expandEvents(events: readonly GameEvent[], opts: { revealOpponent: boolean }): VisualStep[] {
  const steps: VisualStep[] = [];
  let holes = 0;
  for (const e of events) {
    steps.push({ kind: 'engine', event: e });
    if (e.t === 'hole' && ++holes === 4) {
      steps.push({ kind: 'revealHole', seat: 0 });
      if (opts.revealOpponent) steps.push({ kind: 'revealHole', seat: 1 });
    }
    if (e.t === 'street') steps.push({ kind: 'revealBoard', count: e.cards.length });
  }
  return steps;
}

const BASE_MS: Record<string, number> = {
  shuffle: 900,
  cleanup: 650,
  revealHole: 420,
  handStart: 750,
  blind: 380,
  hole: 210,
  action: 520,
  fold: 600,
  betReturned: 480,
  collect: 520,
  burn: 230,
  street: 300,
  showdown: 1300,
  award: 1100,
  handEnd: 150,
  matchEnd: 0,
};

/** 이 단계가 끝날 때까지 기다릴 시간 (속도 1 기준, ms) */
export function stepDuration(step: VisualStep): number {
  switch (step.kind) {
    case 'engine': {
      const e = step.event;
      if (e.t === 'action' && e.kind === 'fold') return BASE_MS.fold!;
      if (e.t === 'street') return BASE_MS.street! + 110 * e.cards.length;
      return BASE_MS[e.t] ?? 300;
    }
    case 'revealBoard':
      return 420 + 130 * (step.count - 1);
    default:
      return BASE_MS[step.kind]!;
  }
}

const KIND_TEXT: Record<ActionKind, string> = { fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈' };
const STREET_TEXT: Record<Street, string> = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운' };
const won = (n: number) => n.toLocaleString();

function seatChip(seat: Seat): ChipLoc {
  return seat === 0 ? 'seat0' : 'seat1';
}
function betChip(seat: Seat): ChipLoc {
  return seat === 0 ? 'bet0' : 'bet1';
}

/** 이전 단계에서 도착한 칩 정리: 좌석에 도착한 묶음은 스택에 흡수, 팟의 묶음은 하나로 합친다 */
function settleChips(v: VisualState): VChips[] {
  const kept = v.chips.filter((c) => c.loc !== 'seat0' && c.loc !== 'seat1');
  const inPot = kept.filter((c) => c.loc === 'pot');
  if (inPot.length <= 1) return kept;
  const rest = kept.filter((c) => c.loc !== 'pot');
  return [...rest, { id: `pot-${v.seq}`, amount: inPot.reduce((s, c) => s + c.amount, 0), from: 'pot', loc: 'pot' }];
}

export function applyStep(prev: VisualState, step: VisualStep): VisualState {
  const v: VisualState = {
    ...prev,
    seq: prev.seq + 1,
    stacks: [...prev.stacks],
    bets: [...prev.bets],
    badges: [...prev.badges],
    cards: prev.cards,
    chips: settleChips(prev),
  };
  const id = (p: string) => `${p}-${v.seq}`;

  switch (step.kind) {
    case 'shuffle':
      v.shuffling = true;
      return v;

    case 'cleanup':
      // 모든 카드를 딜러(덱)에게 회수
      v.cards = v.cards.map((c) => ({ ...c, loc: { at: 'deck' }, faceUp: false, highlight: false, dim: false }));
      v.chips = [];
      v.badges = [null, null];
      v.showdown = null;
      v.result = null;
      return v;

    case 'revealHole':
      v.cards = v.cards.map((c) => (c.loc.at === 'hole' && c.loc.seat === step.seat ? { ...c, faceUp: true } : c));
      return v;

    case 'revealBoard': {
      const from = v.board.length - step.count;
      v.cards = v.cards.map((c) => (c.loc.at === 'board' && c.loc.index >= from ? { ...c, faceUp: true } : c));
      return v;
    }

    case 'engine':
      return applyEvent(v, step.event, id);
  }
}

function applyEvent(v: VisualState, e: GameEvent, id: (p: string) => string): VisualState {
  switch (e.t) {
    case 'handStart':
      return {
        ...v,
        handNo: e.handNo, dealer: e.dealer, sb: e.sb, bb: e.bb, level: e.level,
        stacks: [...e.stacks], bets: [0, 0], pot: 0,
        cards: [], chips: [], badges: [null, null],
        street: 'preflop', board: [], showdown: null, result: null, shuffling: false,
        log: [{ kind: 'street', text: `핸드 #${e.handNo} · 블라인드 ${won(e.sb)}/${won(e.bb)}` }],
      };

    case 'blind':
      v.stacks[e.seat] -= e.amount;
      v.bets[e.seat] += e.amount;
      v.chips = [...v.chips, { id: id('blind'), amount: e.amount, from: seatChip(e.seat), loc: betChip(e.seat) }];
      v.badges[e.seat] = { text: `${e.kind.toUpperCase()} ${won(e.amount)}`, kind: 'blind' };
      v.log = [...v.log, { kind: 'act', seat: e.seat, text: `${e.kind === 'sb' ? '스몰' : '빅'} 블라인드 ${won(e.amount)}${e.allIn ? ' (올인)' : ''}`, tone: 'blind' }];
      return v;

    case 'hole':
      v.cards = [
        ...v.cards,
        { id: `h${e.seat}${e.index}`, card: e.card, loc: { at: 'hole', seat: e.seat, index: e.index }, faceUp: false, highlight: false, dim: false, z: v.cards.length },
      ];
      return v;

    case 'action': {
      v.stacks[e.seat] -= e.amount;
      v.bets[e.seat] = e.to;
      if (e.amount > 0) v.chips = [...v.chips, { id: id('bet'), amount: e.amount, from: seatChip(e.seat), loc: betChip(e.seat) }];
      v.badges[e.seat] = e.allIn
        ? { text: `올인 ${won(e.to)}`, kind: 'allin' }
        : { text: e.kind === 'bet' || e.kind === 'raise' ? `${KIND_TEXT[e.kind]} ${won(e.to)}` : e.kind === 'call' ? `콜 ${won(e.amount)}` : KIND_TEXT[e.kind], kind: e.kind };
      v.log = [...v.log, { kind: 'act', seat: e.seat, text: v.badges[e.seat]!.text, tone: v.badges[e.seat]!.kind }];
      if (e.kind === 'fold') {
        // 폴드한 카드는 뒷면으로 버림 더미에
        let k = v.cards.filter((c) => c.loc.at === 'muck').length;
        v.cards = v.cards.map((c) =>
          c.loc.at === 'hole' && c.loc.seat === e.seat ? { ...c, loc: { at: 'muck', index: k++ }, faceUp: false, z: 100 + k } : c,
        );
      }
      return v;
    }

    case 'betReturned': {
      v.stacks[e.seat] += e.amount;
      v.bets[e.seat] -= e.amount;
      const bet = betChip(e.seat);
      v.chips = [
        ...v.chips.filter((c) => c.loc !== bet),
        ...(v.bets[e.seat] > 0 ? [{ id: id('kept'), amount: v.bets[e.seat], from: bet, loc: bet }] : []),
        { id: id('ret'), amount: e.amount, from: bet, loc: seatChip(e.seat) },
      ];
      return v;
    }

    case 'collect':
      v.chips = v.chips.map((c) => (c.loc === 'bet0' || c.loc === 'bet1' ? { ...c, loc: 'pot' } : c));
      v.pot = e.pot;
      v.bets = [0, 0];
      return v;

    case 'burn': {
      const n = v.cards.filter((c) => c.loc.at === 'burn').length;
      v.cards = [...v.cards, { id: `b${n}`, card: e.card, loc: { at: 'burn', index: n }, faceUp: false, highlight: false, dim: false, z: 50 + n }];
      return v;
    }

    case 'street': {
      const start = e.board.length - e.cards.length;
      v.cards = [
        ...v.cards,
        ...e.cards.map((card, i) => ({
          id: `c${start + i}`, card, loc: { at: 'board', index: start + i } as CardLoc,
          faceUp: false, highlight: false, dim: false, z: 20 + start + i,
        })),
      ];
      v.board = e.board.slice();
      v.street = e.street;
      v.badges = [null, null];
      v.log = [...v.log, { kind: 'street', text: `${STREET_TEXT[e.street]} · ${e.cards.map(formatCard).join(' ')}` }];
      return v;
    }

    case 'showdown': {
      const winners: Seat[] = e.scores[0] === e.scores[1] ? [0, 1] : [e.scores[0] > e.scores[1] ? 0 : 1];
      const best = new Set(winners.flatMap((s) => e.bestFive[s]));
      v.cards = v.cards.map((c) => {
        if (c.loc.at !== 'hole' && c.loc.at !== 'board') return c;
        const inWinnerHand = c.loc.at === 'board' || winners.includes(c.loc.seat);
        // 온라인에서는 상대 홀카드가 가려진 값(HIDDEN_CARD)으로 놓여 있다가 쇼다운 이벤트의 카드로 바뀐다
        const card = c.loc.at === 'hole' ? e.hole[c.loc.seat][c.loc.index] ?? c.card : c.card;
        return { ...c, card, faceUp: true, highlight: inWinnerHand && best.has(card), dim: !(inWinnerHand && best.has(card)) };
      });
      v.showdown = { scores: e.scores, bestFive: e.bestFive };
      v.street = 'showdown';
      return v;
    }

    case 'award': {
      const pot = v.chips.filter((c) => c.loc === 'pot');
      const others = v.chips.filter((c) => c.loc !== 'pot');
      const flights: VChips[] = ([0, 1] as Seat[])
        .filter((s) => e.won[s] > 0)
        .map((s) => ({ id: id(`win${s}`), amount: e.won[s], from: 'pot', loc: seatChip(s) }));
      // 팟 칩이 승자 쪽으로 이동 (찹이면 두 갈래)
      v.chips = pot.length ? [...others, ...flights] : others;
      v.stacks = [...e.stacks];
      v.pot = 0;
      if (e.winner === 'split') v.badges = [{ text: '찹', kind: 'win' }, { text: '찹', kind: 'win' }];
      else v.badges[e.winner] = { text: `+${won(e.won[e.winner])}`, kind: 'win' };
      v.log = [
        ...v.log,
        e.winner === 'split'
          ? { kind: 'street', text: `무승부 · 팟을 ${won(e.won[0])} / ${won(e.won[1])}로 나눔` }
          : { kind: 'act', seat: e.winner, text: `팟 ${won(e.won[e.winner])} 획득`, tone: 'win' },
      ];
      return v;
    }

    case 'handEnd':
      v.result = e.result;
      return v;

    case 'matchEnd':
      v.matchWinner = e.winner;
      return v;
  }
}
