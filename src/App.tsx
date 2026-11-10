import { motion, useAnimationControls } from 'framer-motion';
import { useEffect, useState } from 'react';
import { useNav, type Tab } from './store/navStore';
import { useSettings } from './store/settingsStore';
import { AchievementToast } from './ui/components/AchievementToast';
import { LogoMark } from './ui/components/Logo';
import { Splash } from './ui/components/Splash';
import { CoachScreen } from './ui/screens/CoachScreen';
import { OnlineScreen } from './ui/screens/OnlineScreen';
import { RankingScreen } from './ui/screens/RankingScreen';
import { ReplayScreen } from './ui/screens/ReplayScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import { ShareScreen } from './ui/screens/ShareScreen';
import { StatsScreen } from './ui/screens/StatsScreen';
import { TableScreen } from './ui/screens/TableScreen';
import { useBackgroundMusic } from './ui/sound/music';

// 화면 전환은 탭 상태로 (D-017). 테이블은 숨겨도 언마운트하지 않아 게임이 그대로 이어진다.
// #share=<id> 링크로 열면 공유된 핸드를 먼저 보여준다 (D-040).
// 탭을 바꾸면 짧은 페이드/슬라이드(0.2초), 첫 로딩에는 로고 스플래시 (D-054, 애니메이션을 끄면 둘 다 생략).
const TABS: { id: Tab; label: string }[] = [
  { id: 'table', label: '테이블' },
  { id: 'online', label: '온라인' },
  { id: 'coach', label: '코치' },
  { id: 'stats', label: '통계' },
  { id: 'replay', label: '리플레이' },
  { id: 'ranking', label: '랭킹' },
  { id: 'settings', label: '설정' },
];

const shareIdFromHash = () => /^#share=([A-Za-z0-9_-]{8})$/.exec(location.hash)?.[1] ?? null;

export default function App() {
  const tab = useNav((s) => s.tab);
  const setTab = useNav((s) => s.setTab);
  const [shareId, setShareId] = useState(shareIdFromHash);
  const speed = useSettings((s) => s.animSpeed);
  useBackgroundMusic();

  useEffect(() => {
    const onHash = () => setShareId(shareIdFromHash());
    window.addEventListener('hashchange', onHash);
    // 온라인 게임 중에 새로고침했으면 온라인 탭으로 (같은 자리로 이어진다)
    try {
      if (sessionStorage.getItem('holdem-resume')) setTab('online');
    } catch {
      /* 무시 */
    }
    return () => window.removeEventListener('hashchange', onHash);
  }, [setTab]);

  // 테이블은 마운트를 유지하므로 다시 보일 때 컨트롤로 들어오는 효과만 준다
  const tableAnim = useAnimationControls();
  const showTable = tab === 'table' && !shareId;
  useEffect(() => {
    if (!showTable) return;
    if (speed <= 0) return void tableAnim.set({ opacity: 1, y: 0 });
    void tableAnim.start({ opacity: [0, 1], y: [8, 0], transition: { duration: 0.2, ease: 'easeOut' } });
  }, [showTable, speed, tableAnim]);
  const screenIn = speed <= 0 ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.2, ease: 'easeOut' as const } };

  const closeShare = () => {
    history.replaceState(null, '', location.pathname);
    setShareId(null);
  };

  return (
    <div className="app">
      <Splash />
      <header className="topbar">
        <div className="brand">
          <LogoMark />
          <span className="brand-text">Hold'em Lab</span>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={tab === t.id && !shareId ? 'on' : ''}
              onClick={() => {
                if (shareId) closeShare();
                setTab(t.id);
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <AchievementToast />
      <main>
        {shareId && <ShareScreen id={shareId} onClose={closeShare} />}
        <motion.div hidden={!showTable} animate={tableAnim} className="screen">
          <TableScreen active={showTable} />
        </motion.div>
        {!shareId && tab !== 'table' && (
          <motion.div key={tab} className="screen" {...screenIn}>
            {tab === 'online' && <OnlineScreen active />}
            {tab === 'coach' && <CoachScreen />}
            {tab === 'settings' && <SettingsScreen />}
            {tab === 'stats' && <StatsScreen />}
            {tab === 'replay' && <ReplayScreen active />}
            {tab === 'ranking' && <RankingScreen />}
          </motion.div>
        )}
      </main>
    </div>
  );
}
