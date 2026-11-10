import { AnimatePresence, motion } from 'framer-motion';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSettings } from '../../store/settingsStore';

// 테이블 위 서랍 (D-054): 테이블 오른쪽 위 아이콘 줄 → 누르면 오른쪽에서 밀려 나오는 반투명 패널.
// 여러 개를 열면 세로로 쌓인다. 좁은 화면(≤1100px)에서는 화면 아래에서 올라오는 시트가 되고 한 번에 하나만.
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

  return (
    <>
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
      {narrow && shown.length > 0 && <button type="button" className="drawer-backdrop" aria-label="패널 닫기" onClick={() => setSheet(null)} />}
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
    </>
  );
}
