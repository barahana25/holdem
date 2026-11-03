import { AnimatePresence, motion } from 'framer-motion';
import { useEffect } from 'react';
import { ACHIEVEMENT_MAP } from '../../online/achievements';
import { useOnline } from '../../store/onlineStore';
import { playSound } from '../sound/player';
import { useSettings } from '../../store/settingsStore';

// 새 업적 알림 (D-040). 어느 탭에 있든 화면 위쪽에 4초 동안 뜬다.

export function AchievementToast() {
  const list = useOnline((s) => s.achievements);
  const key = list[0];
  useEffect(() => {
    if (!key) return;
    if (useSettings.getState().sound) playSound('levelUp');
    const t = setTimeout(() => useOnline.setState((s) => ({ achievements: s.achievements.slice(1) })), 4000);
    return () => clearTimeout(t);
  }, [key]);
  const a = key ? ACHIEVEMENT_MAP.get(key) : undefined;
  return (
    <AnimatePresence>
      {a && (
        <motion.div key={a.key} className="achievement-toast" initial={{ opacity: 0, y: -30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -30 }}>
          <span className="ach-icon">{a.icon}</span>
          <div>
            <div className="small muted">업적 달성!</div>
            <b>{a.title}</b>
            <div className="small">{a.desc}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
