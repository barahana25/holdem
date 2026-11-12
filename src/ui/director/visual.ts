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
  /** 이번 핸드에 올인한 좌석 (D-054: 테이블을 어둡게, 그 좌석에 스포트라이트) */
  allIn: Pair<boolean>;
  /** 시작 칩 — 큰 승리(팟이 그 절반 이상) 판정 기준 */
  startStack: number;
  /** 방금 팟을 가져간 좌석 (승리 연출). big = 시작 칩의 절반 이상 또는 올인 쇼다운 승리 */
  lastWin: { seats: Seat[]; amount: number; big: boolean; seq: number } | null;
}

export type VisualStep =
  | { kind: 'engine'; event: GameEvent }
  | { kind: 'shuffle' }
  | { kind: 'cleanup' }
  | { kind: 'revealHole'; seat: Seat }
  | { kind: 'revealBoard'; count: number }
  /** 올인 런아웃: 보드 한 장을 천천히 뒤집는다 (D-054) */
  | { kind: 'revealOne'; index: number };

export function initialVisual(stacks: Pair<number> = [0, 0]): VisualState {
  return {
    handNo: 0, dealer: null, sb: 0, bb: 0, level: 0,
    stacks, bets: [0, 0], pot: 0,
    cards: [], chips: [], badges: [null, null],
    street: 'preflop', board: [],
    showdown: null, result: null, matchWinner: null,
    shuffling: false, log: [], seq: 0,
    allIn: [false, false], startStack: Math.max(...stacks), lastWin: null,
  };
}

/**
 * 올인 런아웃의 첫 street 이벤트 위치 (없으면 -1).
 * 더 행동할 사람이 없어 남은 보드를 한꺼번에 까는 경우 = 마지막 행동 뒤에 행동 없이 보드가 깔리고 쇼다운이 온다.
 */
export function runoutStart(events: readonly { t: string }[]): number {
  const sd = events.findIndex((e) => e.t === 'showdown');
  if (sd < 0) return -1;
  let lastAction = -1;
  events.forEach((e, i) => {
    if (e.t === 'action' && i < sd) lastAction = i;
  });
  return events.findIndex((e, i) => e.t === 'street' && i > lastAction && i < sd);
}

/**
 * 엔진 이벤트를 연출 단계로 펼친다
 * - 홀카드 4장이 모두 놓이면 내 카드를 뒤집는다 (관전 모드면 상대 카드도)
 * - 보드 카드는 뒷면으로 놓은 뒤 뒤집는다
 */
export function expandEvents(events: readonly GameEvent[], opts: { revealOpponent: boolean }): VisualStep[] {
  const steps: VisualStep[] = [];
  let holes = 0;
  // 올인 런아웃(D-054): 남은 보드를 깔기 전에 양쪽 카드를 공개하고, 보드는 한 장씩 천천히
  const runout = runoutStart(events);
  events.forEach((e, i) => {
    if (i === runout && !opts.revealOpponent) steps.push({ kind: 'revealHole', seat: 1 });
    steps.push({ kind: 'engine', event: e });
    if (e.t === 'hole' && ++holes === 4) {
      steps.push({ kind: 'revealHole', seat: 0 });
      if (opts.revealOpponent) steps.push({ kind: 'revealHole', seat: 1 });
    }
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

/** 이 단계가 끝날 때까지 기다릴 시간 (속도 1 기준, ms). next: 단계를 반영한 뒤 상태 (큰 승리면 award를 더 길게) */
export function stepDuration(step: VisualStep, next?: VisualState): number {
  switch (step.kind) {
    case 'engine': {
      const e = step.event;
      if (e.t === 'action' && e.kind === 'fold') return BASE_MS.fold!;
      if (e.t === 'street') return BASE_MS.street! + 110 * e.cards.length;
      if (e.t === 'award' && next?.lastWin?.big) return BASE_MS.award! + 1100;
      return BASE_MS[e.t] ?? 300;
    }
    case 'revealBoard':
      return 420 + 130 * (step.count - 1);
    case 'revealOne':
      // 플랍 석 장은 조금 빠르게, 턴·리버는 뜸을 들인다
      return step.index < 3 ? 700 : 950;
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
      v.lastWin = null;
      v.allIn = [false, false];
      return v;

    case 'revealHole':
      v.cards = v.cards.map((c) => (c.loc.at === 'hole' && c.loc.seat === step.seat ? { ...c, faceUp: true } : c));
      return v;

    case 'revealBoard': {
      const from = v.board.length - step.count;
      v.cards = v.cards.map((c) => (c.loc.at === 'board' && c.loc.index >= from ? { ...c, faceUp: true } : c));
      return v;
    }

    case 'revealOne':
      v.cards = v.cards.map((c) => (c.loc.at === 'board' && c.loc.index === step.index ? { ...c, faceUp: true } : c));
      return v;

    case 'engine':
      return applyEvent(v, step.event, id);
  }
}

/**
 * 칩이 더 많은 쪽의 올인은 상대가 받을 수 없는 초과분을 돌려받는다.
 * 배지와 기록의 "올인 금액"을 실제로 걸린 금액으로 고친다 (엔진 기록은 그대로)
 */
export function relabelAllIn<L extends { kind: string; text: string; seat?: number; tone?: string }>(
  v: { badges: ({ text: string; kind: string } | null)[]; log: L[] },
  seat: number,
  kept: number,
): void {
  const badge = v.badges[seat];
  if (badge?.kind !== 'allin') return;
  const text = `올인 ${won(kept)}`;
  v.badges[seat] = { ...badge, text };
  let i = v.log.length - 1;
  while (i >= 0 && !(v.log[i]!.kind === 'act' && v.log[i]!.seat === seat)) i--;
  if (i >= 0 && v.log[i]!.tone === 'allin') v.log = v.log.map((l, j) => (j === i ? { ...l, text } : l));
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
        allIn: [false, false], lastWin: null, startStack: v.startStack || Math.max(...e.stacks),
      };

    case 'blind':
      v.stacks[e.seat] -= e.amount;
      v.bets[e.seat] += e.amount;
      if (e.allIn) v.allIn[e.seat] = true;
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
      if (e.allIn) v.allIn[e.seat] = true;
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
      // 상대가 접어서 돌려받은 경우는 그대로 둔다 — 상대가 올인으로 받아서 남은 초과분일 때만
      if (v.badges[e.seat === 0 ? 1 : 0]?.kind !== 'fold') relabelAllIn(v, e.seat, v.bets[e.seat]);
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
      // 승리 연출 (D-054): 혼자 가져간 팟이 시작 칩의 절반 이상이거나 올인 쇼다운이면 큰 승리
      const winSeats = ([0, 1] as Seat[]).filter((s) => e.won[s] > 0);
      const amount = Math.max(e.won[0], e.won[1]);
      v.lastWin = { seats: winSeats, amount, big: e.winner !== 'split' && (amount >= v.startStack / 2 || (!!v.showdown && (v.allIn[0] || v.allIn[1]))), seq: v.seq };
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
