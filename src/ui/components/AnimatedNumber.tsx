import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../../store/settingsStore';

/** 숫자가 바뀌면 이전 값에서 새 값까지 세어 올라가는(내려가는) 표시 */
export function AnimatedNumber({ value, durationMs = 600 }: { value: number; durationMs?: number }) {
  const speed = useSettings((s) => s.animSpeed);
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value || speed <= 0) {
      fromRef.current = value;
      setShown(value);
      return;
    }
    const total = durationMs / speed;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min((now - t0) / total, 1);
      const eased = 1 - (1 - t) ** 3;
      const v = Math.round(from + (value - from) * eased);
      fromRef.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, speed, durationMs]);

  return <>{shown.toLocaleString('ko-KR')}</>;
}
