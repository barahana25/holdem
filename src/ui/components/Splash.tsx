import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { useSettings } from '../../store/settingsStore';
import { LogoMark } from './Logo';

// 첫 로딩 스플래시 (D-054): 로고가 잠깐 보였다가 준비되면(글꼴 로드 또는 0.6초) 바로 사라진다 — 길어야 1초. 애니메이션을 끄면 생략.

const MIN_MS = 350;
const MAX_MS = 900;

export function Splash() {
  const speed = useSettings((s) => s.animSpeed);
  const [show, setShow] = useState(() => speed > 0);
  useEffect(() => {
    if (!show) return;
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const wait = Math.max(0, MIN_MS - (performance.now() - t0));
      setTimeout(() => setShow(false), wait);
    };
    const ready = typeof document !== 'undefined' && 'fonts' in document ? document.fonts.ready : Promise.resolve();
    void ready.then(finish);
    const cap = setTimeout(finish, MAX_MS);
    return () => clearTimeout(cap);
  }, [show]);
  return (
    <AnimatePresence>
      {show && (
        <motion.div className="splash" role="status" aria-label="불러오는 중" initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          <motion.div className="splash-inner" initial={{ scale: 0.86, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.35, ease: [0.22, 0.9, 0.3, 1] }}>
            <LogoMark size={84} />
            <div className="splash-title">Hold'em Lab</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
