import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../../store/settingsStore';
import { AnimatedNumber } from './AnimatedNumber';

// 승리 연출 (D-054): 팟이 도착한 좌석에서 칩이 튀어 오르고, 큰 승리면 가운데 "BIG WIN" 배너에 금액이 올라간다.
// 애니메이션 속도 0이면 아무것도 그리지 않는다 (결과 배너만 남는다).

const CHIP_COLORS = ['#d4a62a', '#c0392b', '#2563a8', '#2f8a3b', '#6b3fa0', '#e8c36a'];

/** 좌석 위치(x, y)에서 칩 12개가 사방으로 튀어 올랐다가 사라진다. seq가 바뀌면 다시 */
export function ChipBurst({ x, y, seq }: { x: number; y: number; seq: number }) {
  const speed = useSettings((s) => s.animSpeed);
  // 흩어지는 방향은 seq로 고정해 같은 핸드를 다시 그려도 똑같다
  const parts = useMemo(() => {
    let h = seq * 2654435761;
    const rnd = () => ((h = (h * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    return Array.from({ length: 12 }, (_, i) => {
      const a = (-Math.PI / 2) + (rnd() - 0.5) * Math.PI * 1.3;
      const d = 60 + rnd() * 70;
      return { id: i, dx: Math.cos(a) * d, dy: Math.sin(a) * d - 30, rot: (rnd() - 0.5) * 540, color: CHIP_COLORS[i % CHIP_COLORS.length]!, delay: rnd() * 0.08 };
    });
  }, [seq]);
  if (speed <= 0) return null;
  return (
    <div className="chip-burst" style={{ left: x, top: y }} aria-hidden>
      {parts.map((p) => (
        <motion.span
          key={`${seq}-${p.id}`}
          className="burst-chip"
          style={{ background: p.color }}
          initial={{ x: 0, y: 0, opacity: 1, scale: 0.6, rotate: 0 }}
          animate={{ x: p.dx, y: [0, p.dy, p.dy + 40], opacity: [1, 1, 0], scale: 1, rotate: p.rot }}
          transition={{ duration: 0.95 / speed, delay: p.delay / speed, ease: 'easeOut', times: [0, 0.55, 1] }}
        />
      ))}
    </div>
  );
}

/** 큰 승리 배너: 금액이 0에서 올라가고 잠시 뒤 사라진다 */
export function BigWinBanner({ amount, seq, x = 500, y = 300 }: { amount: number; seq: number; x?: number; y?: number }) {
  const speed = useSettings((s) => s.animSpeed);
  const [show, setShow] = useState(true);
  // 0에서 시작해 금액까지 세어 올라간다 (마운트 뒤 목표를 바꿔 AnimatedNumber가 움직이게)
  const [target, setTarget] = useState(0);
  useEffect(() => {
    setShow(true);
    setTarget(0);
    const raf = requestAnimationFrame(() => setTarget(amount));
    if (speed <= 0) return () => cancelAnimationFrame(raf);
    const t = setTimeout(() => setShow(false), 3000 / speed);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [seq, amount, speed]);
  if (speed <= 0) return null;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key={seq}
          className="big-win"
          style={{ left: x, top: y }}
          role="status"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: [0.6, 1.12, 1] }}
          exit={{ opacity: 0, scale: 1.1 }}
          transition={{ duration: 0.55 / speed, times: [0, 0.6, 1] }}
        >
          <div className="bw-title">BIG WIN</div>
          <div className="bw-amount">
            +<AnimatedNumber value={target} durationMs={1400} />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
