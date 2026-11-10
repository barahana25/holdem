import { AnimatePresence, motion } from 'framer-motion';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSettings } from '../../store/settingsStore';

// 보조 패널 서랍 (D-054, D-055): 넓은 화면에서는 테이블 **옆** 열(펠트를 덮지 않는다) — 위에 아이콘 줄, 아래에 연 패널이 세로로 쌓이고
// 테이블 높이 안에서 스크롤한다. 모두 닫으면 열은 아이콘 세로 줄로 좁아진다.
// 좁은 화면(≤1100px)에서는 테이블 위 아이콘 줄 + 화면 아래에서 올라오는 시트, 한 번에 하나만.
// 열림 상태는 부모가 쥔다(설정에 저장되거나 showAiDebug 같은 기존 설정을 그대로 쓴다).

export interface DrawerItem {
  id: string;
  icon: string;
  label: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** 새 소식 개수 — 닫혀 있는 동안 늘어나면 아이콘에 점 */
  count?: number;
  render: () => ReactNode;
}

const NARROW = '(max-width: 1100px)';

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function TableDrawers({ items }: { items: DrawerItem[] }) {
  const narrow = useNarrow();
  const speed = useSettings((s) => s.animSpeed);
  // 좁은 화면: 시트에 보이는 하나 (저장하지 않는다 — 폰에서는 기본으로 아무것도 덮지 않게)
  const [sheet, setSheet] = useState<string | null>(null);
  // 닫혀 있는 동안 늘어난 count를 점으로 (연 순간 본 것으로 친다)
  const seen = useRef<Record<string, number>>({});
  const visible = (it: DrawerItem) => (narrow ? sheet === it.id : it.open);
  for (const it of items) if (visible(it) && it.count !== undefined) seen.current[it.id] = it.count;
  const dur = speed <= 0 ? 0 : 0.22 / speed;

  const toggle = (it: DrawerItem) => {
    if (narrow) {
      const next = sheet === it.id ? null : it.id;
      setSheet(next);
      // AI 판단 근거처럼 열림이 곧 기능(패 공개)인 서랍은 상태도 같이 바꾼다
      if (it.id === 'aiDebug') it.onToggle(next === it.id);
      else if (next === it.id && !it.open) it.onToggle(true);
      return;
    }
    it.onToggle(!it.open);
  };
  const shown = items.filter(visible);

  const bar = (
    <div className="drawer-bar" role="toolbar" aria-label="보조 패널">
        {items.map((it) => {
          const dot = !visible(it) && it.count !== undefined && it.count > (seen.current[it.id] ?? 0);
          return (
            <button key={it.id} type="button" className={`drawer-btn${visible(it) ? ' on' : ''}`} aria-pressed={visible(it)} title={it.label} onClick={() => toggle(it)}>
              <span aria-hidden>{it.icon}</span>
              <span className="drawer-label">{it.label}</span>
              {dot && <i className="drawer-dot" aria-label="새 소식" />}
            </button>
          );
        })}
    </div>
  );
  const stack = (
      <div className={`drawer-stack${narrow ? ' sheet' : ''}${shown.length ? '' : ' empty'}`}>
        <AnimatePresence initial={false}>
          {shown.map((it) => (
            <motion.div
              key={it.id}
              className="drawer"
              initial={narrow ? { y: 40, opacity: 0 } : { x: 60, opacity: 0 }}
              animate={{ x: 0, y: 0, opacity: 1 }}
              exit={narrow ? { y: 40, opacity: 0 } : { x: 60, opacity: 0 }}
              transition={{ duration: dur, ease: [0.22, 0.9, 0.3, 1] }}
            >
              {it.render()}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
  );

  if (narrow)
    return (
      <>
        {bar}
        {shown.length > 0 && <button type="button" className="drawer-backdrop" aria-label="패널 닫기" onClick={() => setSheet(null)} />}
        {stack}
      </>
    );
  // 넓은 화면: 테이블 옆 열. 내용은 열 안에 절대 위치로 넣어 열이 테이블보다 길어지지 않게 한다
  // (길어지면 행동 버튼이 밀리고, 창 높이 맞춤(Stage fit)이 테이블을 더 줄인다)
  return (
    <aside className={`drawer-col${shown.length ? ' open' : ''}`}>
      <div className="drawer-inner">
        {bar}
        {stack}
      </div>
    </aside>
  );
}
