import { type ReactNode, useLayoutEffect, useRef } from 'react';

/**
 * 행동 바 자리의 높이를 "지금까지 가장 컸던 높이"로 붙잡는다 (D-057).
 * 내 차례(금액 안내 줄 있음)·상대 차례·핸드 사이("다음 핸드")마다 바 높이가 달라 아래 끝이 오르내렸고,
 * 그 때문에 페이지 높이가 흔들려 테이블까지 움직여 보였다.
 *  - 커질 때만 따라가고 줄어들지 않는다 (min-height를 지금 높이로 — 같은 값이라 크기 변화가 없어 ResizeObserver가 다시 돌지 않는다)
 *  - 폭이 바뀌면(줄바꿈이 달라진다) 다음 프레임에 다시 잰다. resetKey가 바뀌어도(예: 시작 화면 → 게임) 다시 잰다
 * fill: 안의 바가 붙잡은 높이를 꽉 채운다 / bottom: 바를 아래에 붙이고 위에 보조 줄(예약·선물)을 둔다
 */
export function StableBar({ children, resetKey, mode = 'fill' }: { children: ReactNode; resetKey?: string; mode?: 'fill' | 'bottom' }) {
  const ref = useRef<HTMLDivElement>(null);
  const max = useRef(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.minHeight = '';
    max.current = 0;
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = ref.current!;
    let width = el.clientWidth;
    let frame = 0;
    const remeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.style.minHeight = '';
        max.current = el.offsetHeight;
        el.style.minHeight = `${max.current}px`;
      });
    };
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        remeasure();
        return;
      }
      const h = el.offsetHeight;
      if (h > max.current) {
        max.current = h;
        el.style.minHeight = `${h}px`;
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={ref} className={`stable-bar ${mode}`}>
      {children}
    </div>
  );
}
