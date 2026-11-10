import { AnimatePresence, motion } from 'framer-motion';
import { useRef } from 'react';
import { describeScore, handName } from '../../engine/evaluator';
import { HIDDEN_CARD } from '../../online/protocol';
import { useSettings } from '../../store/settingsStore';
import type { MVCard, MVChips, MVisualState } from '../director/multiVisual';
import { currentHandLabel, won } from '../format';
import { CARD } from '../table/layout';
import { buttonPos, M_DECK, M_POT, multiCardPose, multiChipPos, seatPos } from '../table/multiLayout';
import { AnimatedNumber } from './AnimatedNumber';
import { ChipStack } from './ChipStack';
import { CardBack, CardFace } from './PlayingCard';
import { SeatAvatar, SeatPlate, type SeatRing, useTimeLeft } from './Seat';
import { Deck, Felt, Stage, stageFxClass } from './Table';
import { BigWinBanner, ChipBurst } from './WinFx';

// 다인원 테이블 (D-037). 상태(MVisualState)만 받아 그린다 — 온라인 게임과 리플레이가 같이 쓴다.

function MCard({ c, n, speed, hero }: { c: MVCard; n: number; speed: number; hero: number | null }) {
  const pose = multiCardPose(c.loc, n, hero);
  const deck = multiCardPose({ at: 'deck' }, n, hero);
  const everUp = useRef(false);
  if (c.faceUp && c.card !== HIDDEN_CARD) everUp.current = true;
  const lift = c.highlight ? -12 : 0;
  return (
    <motion.div
      className={`tcard${c.highlight ? ' hl' : ''}`}
      style={{ width: CARD.w, height: CARD.h, zIndex: c.highlight ? 200 + c.z : c.z }}
      initial={{ x: deck.x - CARD.w / 2, y: deck.y - CARD.h / 2, rotate: deck.rotate - 120, scale: 0.8 }}
      animate={{ x: pose.x - CARD.w / 2, y: pose.y - CARD.h / 2 + lift, rotate: pose.rotate, scale: pose.scale, opacity: c.dim ? 0.42 : 1 }}
      transition={speed <= 0 ? { duration: 0 } : { type: 'spring', duration: 0.5 / speed, bounce: 0.25 }}
    >
      <motion.div className="flipper" initial={false} animate={{ rotateY: c.faceUp ? 0 : 180 }} transition={speed <= 0 ? { duration: 0 } : { duration: 0.4 / speed, ease: 'easeInOut' }}>
        <div className="face front">{everUp.current ? <CardFace card={c.card} /> : null}</div>
        <div className="face back">
          <CardBack />
        </div>
      </motion.div>
    </motion.div>
  );
}

function MChips({ chips, n, offset, speed, hero }: { chips: MVChips; n: number; offset: number; speed: number; hero: number | null }) {
  const from = multiChipPos(chips.from, n, hero);
  const to = multiChipPos(chips.loc, n, hero);
  return (
    <motion.div
      className="chip-pile"
      initial={{ x: from.x + offset, y: from.y, opacity: chips.from === chips.loc ? 1 : 0.2, scale: 0.8 }}
      animate={{ x: to.x + offset, y: to.y, opacity: 1, scale: 0.85 }}
      transition={speed <= 0 ? { duration: 0 } : { duration: 0.45 / speed, ease: [0.22, 0.9, 0.3, 1] }}
    >
      <div className="center">
        <ChipStack amount={chips.amount} />
      </div>
    </motion.div>
  );
}

/** 차례 시간 고리 (서버 마감 시각 기준). 제한 시간이 없는 방이면 고리 없이 "내 차례" 표시만 */
function useTurnRing({ deadline, total }: { deadline: number | null; total: number }): SeatRing {
  const left = useTimeLeft(deadline);
  if (!deadline) return { kind: 'turn' };
  return { kind: 'timer', fraction: Math.max(0, Math.min(1, left / total)), sec: Math.max(0, Math.ceil(left / 1000)) };
}

function SeatBox({ v, seat, name, turn, deadline, turnMs, hero, reaction, bubble }: { v: MVisualState; seat: number; name: string; turn: boolean; deadline: number | null; turnMs: number; hero: number | null; reaction?: { emoji: string; id: number }; bubble?: { text: string; id: number } }) {
  const p = seatPos(seat, v.n);
  const badge = v.badges[seat];
  const isWinner = !!v.lastWin?.seats.includes(seat) || (!!v.result && (v.result.won[seat] ?? 0) > 0);
  const allIn = !!v.allIn[seat] && !v.lastWin && !v.out[seat];
  const hole = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === seat && c.faceUp && c.card !== HIDDEN_CARD).map((c) => c.card);
  const board = v.cards.filter((c) => c.loc.at === 'board' && c.faceUp).map((c) => c.card);
  const score = v.shownScores[seat];
  const label = score != null ? describeScore(score) : seat === hero && hole.length === 2 ? currentHandLabel(hole, board)?.name : null;
  const ring = useTurnRing({ deadline: turn ? deadline : null, total: turnMs });
  const cls = [
    'mseat',
    seat === hero ? 'me' : '',
    turn ? 'turn' : '',
    isWinner ? 'winner' : '',
    v.out[seat] ? 'out' : '',
    allIn ? 'allin' : '',
    v.folded[seat] || (v.handNo > 0 && !v.inHand[seat]) ? 'folded' : '',
    // 무대 맨 위 자리(1대1의 상대 등)는 말풍선을 위로 띄우면 잘린다 → 옆으로 (왼쪽 절반이면 오른쪽에, 오른쪽 절반이면 왼쪽에)
    seat !== hero && p.y < 120 ? (p.x <= 500 ? 'top-edge' : 'top-edge flip') : '',
  ].join(' ');
  return (
    <div className={cls} style={{ left: p.x, top: p.y }}>
      {v.lastWin?.seats.includes(seat) && <ChipBurst x={seat === hero ? 88 : 75} y={30} seq={v.lastWin.seq} />}
      <SeatAvatar name={name} me={seat === hero} ring={turn ? ring : null} />
      <SeatPlate name={seat === hero ? `${name} (나)` : name} stack={v.stacks[seat] ?? 0} bb={v.bb} me={seat === hero} hand={label ? (score != null ? <b>{label}</b> : label) : undefined} />
      <div className="seat-float">
        <AnimatePresence>
          {bubble && (
            <motion.div
              key={`c${bubble.id}`}
              className="chat-bubble"
              initial={{ opacity: 0, y: 14, scale: 0.7 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.9 }}
              transition={{ type: 'spring', duration: 0.45, bounce: 0.45 }}
            >
              {bubble.text}
            </motion.div>
          )}
          {reaction && (
            <motion.div key={`r${reaction.id}`} className="reaction-bubble" initial={{ opacity: 0, y: 6, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }}>
              {reaction.emoji}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {badge && (
          <motion.div key={badge.text} className={`mbadge ${seat === 0 ? 'below' : p.x > 700 ? 'left' : 'right'} badge-${badge.kind === 'out' ? 'fold' : badge.kind}`} initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            {badge.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ResultBanner({ v, names, spectator }: { v: MVisualState; names: string[]; spectator: boolean }) {
  const r = v.result;
  if (!r) return null;
  const mine = r.won[0] ?? 0;
  const winners = r.winners;
  const title =
    winners.length === 1 ? (winners[0] === 0 && !spectator ? '승리!' : `${names[winners[0]!] ?? '?'} 승리`) : winners.includes(0) && !spectator ? '팟 나눔' : `${winners.length}명이 나눔`;
  const top = r.shown.length ? r.shown.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  const detail = r.endedBy === 'fold' ? '모두 폴드' : top ? handName(top.score) : '';
  const delta = r.deltas[0] ?? 0;
  return (
    <motion.div
      className={`result-banner mresult ${mine > 0 ? 'win' : 'lose'}`}
      initial={{ opacity: 0, scale: 0.7, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ type: 'spring', duration: 0.5, bounce: 0.4 }}
    >
      <div className="rb-title">{title}</div>
      {detail && <div className="rb-detail">{detail}</div>}
      {r.pots.length > 1 && <div className="rb-detail">사이드 팟 {r.pots.length - 1}개</div>}
      {!spectator && <div className="rb-delta">내 손익 {delta >= 0 ? `+${won(delta)}` : `−${won(-delta)}`}</div>}
    </motion.div>
  );
}

/** hero: 나(좌석 0)를 크게 그린다. 관전·리플레이 관전 시점은 null */
export function MultiTable({
  visual: v,
  names,
  turnSeat = null,
  deadline = null,
  turnMs = 30_000,
  hero = 0,
  reactions = {},
  bubbles = {},
  fit = false,
}: {
  visual: MVisualState;
  names: string[];
  turnSeat?: number | null;
  deadline?: number | null;
  /** 차례 제한 시간 (시계 막대의 전체 길이) */
  turnMs?: number;
  hero?: number | null;
  reactions?: Record<number, { emoji: string; id: number }>;
  bubbles?: Record<number, { text: string; id: number }>;
  /** 게임 화면: 창 높이에도 맞춰 행동 버튼이 스크롤 없이 보이게 */
  fit?: boolean;
}) {
  const speed = useSettings((s) => s.animSpeed);
  const counts: Record<string, number> = {};
  const offsets = new Map<string, number>();
  for (const c of v.chips) {
    const k = counts[c.loc] ?? 0;
    offsets.set(c.id, (k % 3) * 14 - 14 + Math.floor(k / 3) * 4);
    counts[c.loc] = k + 1;
  }
  return (
    <Stage fit={fit} className={stageFxClass(v.allIn.some(Boolean), !!v.lastWin, speed)}>
      <Felt />
      <Deck shuffling={v.shuffling} seq={v.seq} speed={speed} pos={M_DECK} />
      {v.cards.map((c) => (
        <MCard key={c.id} c={c} n={v.n} speed={speed} hero={hero} />
      ))}
      {v.chips.map((c) => (
        <MChips key={c.id} chips={c} n={v.n} offset={offsets.get(c.id) ?? 0} speed={speed} hero={hero} />
      ))}
      {v.bets.map((b, s) => {
        if (b <= 0) return null;
        const p = multiChipPos(`bet:${s}`, v.n, hero);
        return (
          <div key={s} className="bet-label small" style={{ left: p.x + 22, top: p.y + 18 }}>
            {won(b)}
          </div>
        );
      })}
      {v.pot > 0 && (
        <div className="pot-label" style={{ left: M_POT.x + 40, top: M_POT.y }}>
          팟 <AnimatedNumber value={v.pot} />
          {v.pots.length > 1 && <span className="side-pots"> · 사이드 {v.pots.slice(1).map(won).join(' / ')}</span>}
        </div>
      )}
      {v.button !== null && (
        <motion.div
          className="dealer-btn"
          initial={false}
          animate={{ x: buttonPos(v.button, v.n, hero).x - 17, y: buttonPos(v.button, v.n, hero).y - 17, rotate: v.handNo * 360 }}
          transition={speed <= 0 ? { duration: 0 } : { duration: 0.7 / speed, ease: [0.45, 0, 0.2, 1] }}
        >
          D
        </motion.div>
      )}
      {Array.from({ length: v.n }, (_, s) => (
        <SeatBox key={s} v={v} seat={s} name={names[s] ?? `좌석 ${s + 1}`} turn={turnSeat === s} deadline={turnSeat === s ? deadline : null} turnMs={turnMs} hero={hero} reaction={reactions[s]} bubble={bubbles[s]} />
      ))}
      {/* BIG WIN은 내 승리일 때만 (관전·리플레이 관전 시점은 누구든) */}
      {v.lastWin?.big && (hero === null || v.lastWin.seats.includes(hero)) && <BigWinBanner amount={v.lastWin.amount} seq={v.lastWin.seq} y={300} />}
      <AnimatePresence>{v.result && <ResultBanner key={v.handNo} v={v} names={names} spectator={hero === null} />}</AnimatePresence>
    </Stage>
  );
}
