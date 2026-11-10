import { AnimatePresence, motion } from 'framer-motion';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { describeScore, handName } from '../../engine/evaluator';
import type { Seat } from '../../engine/game';
import { useSettings } from '../../store/settingsStore';
import type { VCard, VChips, VisualState } from '../director/visual';
import { currentHandLabel, STREET_NAME, won } from '../format';
import { CARD, CHIP_POS, cardPose, DEALER_BUTTON, DECK_POS, SEAT_PANEL, STAGE } from '../table/layout';
import { AnimatedNumber } from './AnimatedNumber';
import { ChipStack } from './ChipStack';
import { CardBack, CardFace } from './PlayingCard';
import { SeatAvatar, SeatPlate, type SeatRing } from './Seat';
import { BigWinBanner, ChipBurst } from './WinFx';

/** 무대 전체에 붙는 연출 클래스: 올인이면 어둡게(결과가 나오면 해제), 애니메이션을 끄면 no-anim */
export function stageFxClass(allIn: boolean, settled: boolean, speed: number): string {
  return [allIn && !settled ? 'allin' : '', speed <= 0 ? 'no-anim' : ''].filter(Boolean).join(' ');
}

/** fit일 때 테이블이 이보다 낮아지지는 않는다 (아주 낮은 창에서는 차라리 스크롤) */
const FIT_MIN_H = 300;

/**
 * 1000×640 가상 무대를 컨테이너 폭에 맞춰 확대/축소.
 * fit: 게임 화면 — 창 높이에도 맞춰, 테이블 아래의 행동 버튼(.table-col 안에서 무대 아래에 오는 것)이 스크롤 없이 보이게 줄인다.
 *      아래 영역 높이는 차례마다 조금씩 달라지므로 가장 컸던 값을 쓰고(테이블이 들썩이지 않게), 창·폭이 바뀔 때만 다시 잰다.
 */
export function Stage({ children, fit = false, className = '' }: { children: ReactNode; fit?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current!;
    const host = el.parentElement!;
    let below = 0;
    const update = (remeasure: boolean) => {
      const byWidth = host.clientWidth / STAGE.w;
      if (!fit || byWidth === 0) return setScale(byWidth);
      const col = el.closest('.table-col');
      const r = el.getBoundingClientRect();
      const now = col ? Math.max(0, col.getBoundingClientRect().bottom - r.bottom) : 0;
      below = remeasure ? now : Math.max(below, now);
      const avail = window.innerHeight - (r.top + window.scrollY) - below - 16;
      setScale(Math.min(byWidth, Math.max(avail, FIT_MIN_H) / STAGE.h));
    };
    const onResize = () => update(true);
    const hostRo = new ResizeObserver(onResize);
    hostRo.observe(host);
    const col = fit ? el.closest('.table-col') : null;
    const colRo = new ResizeObserver(() => update(false));
    if (col) colRo.observe(col);
    if (fit) window.addEventListener('resize', onResize);
    return () => {
      hostRo.disconnect();
      colRo.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [fit]);
  return (
    <div ref={ref} className="stage-outer" style={{ height: STAGE.h * scale, ...(fit ? { width: STAGE.w * scale, margin: '0 auto' } : {}) }}>
      <div className={`stage${className ? ` ${className}` : ''}`} style={{ width: STAGE.w, height: STAGE.h, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

export function Felt() {
  // 화면에 테이블이 여러 개(게임·리플레이) 있을 수 있어 그라데이션 ID를 인스턴스마다 다르게 한다.
  // 같은 ID면 숨겨진 테이블의 정의를 참조해 펠트가 비어 보였다.
  const id = useId().replace(/:/g, '');
  return (
    <svg className="felt" viewBox={`0 0 ${STAGE.w} ${STAGE.h}`} aria-hidden>
      <defs>
        <radialGradient id={`felt-${id}`} cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor="#1f7a4d" />
          <stop offset="70%" stopColor="#13603b" />
          <stop offset="100%" stopColor="#0b432a" />
        </radialGradient>
        {/* 가죽 레일 (D-054): 위는 밝고 아래는 어두운 그라데이션 + 스티치 선 */}
        <linearGradient id={`rail-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6b4427" />
          <stop offset="45%" stopColor="#3e2516" />
          <stop offset="100%" stopColor="#24150b" />
        </linearGradient>
        <linearGradient id={`rail-hi-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="40%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        {/* 펠트 노이즈 질감: 아주 옅은 알갱이 (정적 요소라 한 번만 그려진다) */}
        <filter id={`grain-${id}`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" stitchTiles="stitch" />
          <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.4 0" />
        </filter>
        <clipPath id={`felt-clip-${id}`}>
          <rect x="44" y="84" width="912" height="472" rx="236" />
        </clipPath>
      </defs>
      <rect x="30" y="70" width="940" height="500" rx="250" fill={`url(#rail-${id})`} />
      <rect x="30" y="70" width="940" height="500" rx="250" fill={`url(#rail-hi-${id})`} />
      <rect x="37" y="77" width="926" height="486" rx="243" fill="none" stroke="#c4925e" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="5 4.5" />
      <rect x="44" y="84" width="912" height="472" rx="236" fill={`url(#felt-${id})`} />
      <rect x="44" y="84" width="912" height="472" rx="236" fill="#ffffff" fillOpacity="0.04" filter={`url(#grain-${id})`} clipPath={`url(#felt-clip-${id})`} />
      <rect x="46" y="86" width="908" height="468" rx="234" fill="none" stroke="#000000" strokeOpacity="0.5" strokeWidth="5" />
      <rect x="70" y="108" width="860" height="424" rx="212" fill="none" stroke="#e8c36a" strokeOpacity="0.28" strokeWidth="2" />
      <text x="500" y="392" textAnchor="middle" fill="#ffffff" fillOpacity="0.07" fontSize="34" fontWeight="800" letterSpacing="8" fontFamily="Georgia, serif">
        HOLD'EM LAB
      </text>
      {/* 보드 카드 자리 */}
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={500 + (i - 2) * 80 - CARD.w / 2} y={290 - CARD.h / 2} width={CARD.w} height={CARD.h} rx="6" fill="none" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="1.5" strokeDasharray="4 4" />
      ))}
    </svg>
  );
}

function transitionFor(speed: number, base: number) {
  return speed <= 0 ? { duration: 0 } : { type: 'spring' as const, duration: base / speed, bounce: 0.28 };
}

/** reveal: 아직 뒤집히지 않았어도 앞면으로 보인다 (AI 판단 근거를 켜면 AI 패를 함께 공개) */
function TableCard({ c, speed, reveal = false }: { c: VCard; speed: number; reveal?: boolean }) {
  const faceUp = c.faceUp || reveal;
  const pose = cardPose(c.loc);
  const deck = cardPose({ at: 'deck' });
  // 한 번이라도 앞면이 보였으면 뒤집혀 사라질 때까지 앞면 그림을 유지한다
  const everUp = useRef(false);
  if (faceUp) everUp.current = true;
  const lift = c.highlight ? -16 : 0;
  return (
    <motion.div
      className={`tcard${c.highlight ? ' hl' : ''}`}
      style={{ width: CARD.w, height: CARD.h, zIndex: c.highlight ? 200 + c.z : c.z }}
      initial={{ x: deck.x - CARD.w / 2, y: deck.y - CARD.h / 2, rotate: deck.rotate - 120, scale: 0.92 }}
      animate={{ x: pose.x - CARD.w / 2, y: pose.y - CARD.h / 2 + lift, rotate: pose.rotate, scale: pose.scale, opacity: c.dim ? 0.42 : 1 }}
      transition={transitionFor(speed, 0.55)}
    >
      <motion.div
        className="flipper"
        initial={false}
        animate={{ rotateY: faceUp ? 0 : 180 }}
        transition={speed <= 0 ? { duration: 0 } : { duration: 0.42 / speed, ease: 'easeInOut' }}
      >
        <div className="face front">{everUp.current ? <CardFace card={c.card} /> : null}</div>
        <div className="face back">
          <CardBack />
        </div>
      </motion.div>
    </motion.div>
  );
}

function ChipPile({ chips, offset, speed }: { chips: VChips; offset: number; speed: number }) {
  const from = CHIP_POS[chips.from];
  const to = CHIP_POS[chips.loc];
  return (
    <motion.div
      className="chip-pile"
      initial={{ x: from.x + offset, y: from.y, opacity: chips.from === chips.loc ? 1 : 0.2, scale: 0.9 }}
      animate={{ x: to.x + offset, y: to.y, opacity: 1, scale: 1 }}
      transition={speed <= 0 ? { duration: 0 } : { duration: 0.46 / speed, ease: [0.22, 0.9, 0.3, 1] }}
    >
      <div className="center">
        <ChipStack amount={chips.amount} />
      </div>
    </motion.div>
  );
}

/** 덱: 셔플할 때 두 묶음으로 갈라졌다가 합쳐진다 */
export function Deck({ shuffling, seq, speed, pos = DECK_POS }: { shuffling: boolean; seq: number; speed: number; pos?: { x: number; y: number } }) {
  const halves = [-1, 1];
  return (
    <div className="deck" style={{ left: pos.x - CARD.w / 2, top: pos.y - CARD.h / 2, width: CARD.w, height: CARD.h }}>
      {[3, 2, 1].map((k) => (
        <div key={k} className="deck-layer" style={{ transform: `translate(${k * 1.5}px, ${-k * 1.5}px) rotate(-6deg)` }}>
          <CardBack />
        </div>
      ))}
      {halves.map((dir) => (
        <motion.div
          key={`${dir}-${shuffling ? seq : 'idle'}`}
          className="deck-layer"
          initial={{ x: 0, y: 0, rotate: -6 }}
          animate={
            shuffling && speed > 0
              ? { x: [0, dir * 34, dir * 34, 0], y: [0, -6, -6, 0], rotate: [-6, -6 + dir * 10, -6 + dir * 10, -6] }
              : { x: 0, y: 0, rotate: -6 }
          }
          transition={{ duration: 0.8 / Math.max(speed, 0.01), times: [0, 0.35, 0.65, 1], ease: 'easeInOut' }}
        >
          <CardBack />
        </motion.div>
      ))}
    </div>
  );
}

function DealerButton({ dealer, handNo, speed }: { dealer: Seat | null; handNo: number; speed: number }) {
  if (dealer === null) return null;
  const p = DEALER_BUTTON[dealer];
  return (
    <motion.div
      className="dealer-btn"
      initial={{ x: DECK_POS.x - 17, y: DECK_POS.y - 17, rotate: 0 }}
      // 핸드마다 한 바퀴 굴러가며 상대 자리로 이동
      animate={{ x: p.x - 17, y: p.y - 17, rotate: handNo * 360 }}
      transition={speed <= 0 ? { duration: 0 } : { duration: 0.7 / speed, ease: [0.45, 0, 0.2, 1] }}
    >
      D
    </motion.div>
  );
}

/** 잠깐 보였다 사라지는 안내 (플랍·턴·리버, 블라인드 상승) */
function useToast(v: VisualState): { key: string; text: string; sub?: string } | null {
  const [toast, setToast] = useState<{ key: string; text: string; sub?: string } | null>(null);
  const prevLevel = useRef(v.level);
  const prevHand = useRef(v.handNo);
  useEffect(() => {
    let next: typeof toast = null;
    if (v.street === 'flop' || v.street === 'turn' || v.street === 'river') next = { key: `${v.handNo}-${v.street}`, text: STREET_NAME[v.street] };
    if (v.handNo !== prevHand.current && v.handNo > 1 && v.level > prevLevel.current) next = { key: `lvl-${v.handNo}`, text: '블라인드 상승', sub: `${won(v.sb)} / ${won(v.bb)}` };
    prevLevel.current = v.level;
    prevHand.current = v.handNo;
    if (!next) return;
    setToast(next);
    const t = setTimeout(() => setToast((cur) => (cur?.key === next!.key ? null : cur)), 1100);
    return () => clearTimeout(t);
  }, [v.street, v.handNo, v.level, v.sb, v.bb]);
  return toast;
}

function SeatPanel({ seat, v, thinking, turn = false, name }: { seat: Seat; v: VisualState; thinking: boolean; turn?: boolean; name?: string }) {
  const pos = SEAT_PANEL[seat];
  const badge = v.badges[seat];
  const hole = v.cards.filter((c) => c.loc.at === 'hole' && c.loc.seat === seat && c.faceUp).map((c) => c.card);
  const board = v.cards.filter((c) => c.loc.at === 'board' && c.faceUp).map((c) => c.card);
  const label = hole.length === 2 ? currentHandLabel(hole, board) : null;
  const sdScore = v.showdown?.scores[seat];
  // 팟이 도착한 순간(award)부터 승자 — 결과 배너(handEnd)보다 먼저 빛난다
  const isWinner = v.lastWin?.seats.includes(seat) || (v.result && (v.result.winner === seat || v.result.winner === 'split'));
  const folded = !!v.result && v.result.endedBy === 'fold' && v.result.winner !== seat;
  const allIn = v.allIn[seat] && !v.lastWin;
  // 1대1 상대는 봇 — 아바타는 로봇, 사람(리플레이의 온라인 상대)은 이름 해시
  const shownName = seat === 0 ? '플레이어' : (name ?? '🤖 컴퓨터');
  const ring: SeatRing = thinking ? { kind: 'thinking' } : turn ? { kind: 'turn' } : null;
  return (
    <div className={`seat seat-${seat}${thinking ? ' thinking' : ''}${isWinner ? ' winner' : ''}${turn ? ' turn' : ''}${folded ? ' folded' : ''}${allIn ? ' allin' : ''}`} style={{ left: pos.x, top: pos.y }}>
      {v.lastWin?.seats.includes(seat) && <ChipBurst x={75} y={30} seq={v.lastWin.seq} />}
      <SeatAvatar name={shownName} me={seat === 0} ring={ring} />
      <SeatPlate
        name={shownName.replace(/^🤖 /, '')}
        stack={v.stacks[seat]}
        bb={v.bb}
        me={seat === 0}
        hand={sdScore !== undefined ? <b>{describeScore(sdScore)}</b> : label ? <span title={label.detail}>{label.name}</span> : undefined}
      />
      <AnimatePresence>
        {badge && (
          <motion.div
            key={badge.text}
            className={`badge badge-${badge.kind}`}
            initial={{ opacity: 0, y: seat === 0 ? 8 : -8, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
          >
            {badge.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ResultBanner({ v, oppName = '컴퓨터' }: { v: VisualState; oppName?: string }) {
  const r = v.result;
  if (!r) return null;
  let title: string;
  let detail = '';
  if (r.winner === 'split') {
    title = '무승부 (찹)';
    if (r.scores) detail = handName(r.scores[0]);
  } else {
    title = r.winner === 0 ? '승리!' : `${oppName} 승리`;
    if (r.endedBy === 'fold') detail = `${r.winner === 0 ? oppName : '플레이어'} 폴드`;
    else if (r.scores) detail = describeScore(r.scores[r.winner]);
  }
  const delta = r.deltas[0];
  return (
    <motion.div
      className={`result-banner ${r.winner === 0 ? 'win' : r.winner === 1 ? 'lose' : 'split'}`}
      initial={{ opacity: 0, scale: 0.7, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ type: 'spring', duration: 0.5, bounce: 0.4 }}
    >
      <div className="rb-title">{title}</div>
      {detail && <div className="rb-detail">{detail}</div>}
      <div className="rb-delta">순이익 {delta >= 0 ? `+${won(delta)}` : `−${won(-delta)}`}</div>
    </motion.div>
  );
}

/** 화면 상태(visual)만 받아 그린다. 게임 화면과 리플레이 화면이 같이 쓴다. turn = 지금 행동할 좌석(강조) */
export function Table({ visual: v, thinking = null, turn = null, oppName, revealSeat = null, fit = false }: { visual: VisualState; thinking?: Seat | null; turn?: Seat | null; oppName?: string; revealSeat?: Seat | null; fit?: boolean }) {
  const speed = useSettings((s) => s.animSpeed);
  const toast = useToast(v);

  const pileOffsets = new Map<string, number>();
  const counts: Record<string, number> = {};
  for (const c of v.chips) {
    const k = counts[c.loc] ?? 0;
    pileOffsets.set(c.id, (k % 3) * 16 - 16 + Math.floor(k / 3) * 4);
    counts[c.loc] = k + 1;
  }

  return (
    <Stage fit={fit} className={stageFxClass(v.allIn[0] || v.allIn[1], !!v.lastWin, speed)}>
      <Felt />
      <Deck shuffling={v.shuffling} seq={v.seq} speed={speed} />
      {v.cards.map((c) => (
        <TableCard key={c.id} c={c} speed={speed} reveal={c.loc.at === 'hole' && c.loc.seat === revealSeat} />
      ))}
      {v.chips.map((c) => (
        <ChipPile key={c.id} chips={c} offset={pileOffsets.get(c.id) ?? 0} speed={speed} />
      ))}
      {([0, 1] as Seat[]).map((s) =>
        v.bets[s] > 0 ? (
          <div key={s} className="bet-label" style={{ left: CHIP_POS[s === 0 ? 'bet0' : 'bet1'].x + 46, top: CHIP_POS[s === 0 ? 'bet0' : 'bet1'].y }}>
            {won(v.bets[s])}
          </div>
        ) : null,
      )}
      {v.pot > 0 && (
        <div className="pot-label" style={{ left: CHIP_POS.pot.x + 44, top: CHIP_POS.pot.y }}>
          팟 <AnimatedNumber value={v.pot} />
        </div>
      )}
      <DealerButton dealer={v.dealer} handNo={v.handNo} speed={speed} />
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.key}
            className={`table-toast${toast.sub ? ' level' : ''}`}
            initial={{ opacity: 0, scale: 0.8, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.05, y: -10 }}
            transition={{ duration: 0.28 }}
          >
            <div>{toast.text}</div>
            {toast.sub && <div className="toast-sub">{toast.sub}</div>}
          </motion.div>
        )}
      </AnimatePresence>
      <SeatPanel seat={1} v={v} thinking={thinking === 1} turn={turn === 1} name={oppName} />
      <SeatPanel seat={0} v={v} thinking={false} turn={turn === 0} />
      {/* BIG WIN은 내가(좌석 0) 가져갔을 때만 — 상대의 큰 승리는 결과 배너로 충분하다 */}
      {v.lastWin?.big && v.lastWin.seats.includes(0) && <BigWinBanner amount={v.lastWin.amount} seq={v.lastWin.seq} />}
      <AnimatePresence>{v.result && <ResultBanner key={v.handNo} v={v} oppName={oppName} />}</AnimatePresence>
    </Stage>
  );
}
