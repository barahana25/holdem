import { useNav, type Tab } from './store/navStore';
import { CoachScreen } from './ui/screens/CoachScreen';
import { OnlineScreen } from './ui/screens/OnlineScreen';
import { ReplayScreen } from './ui/screens/ReplayScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import { StatsScreen } from './ui/screens/StatsScreen';
import { TableScreen } from './ui/screens/TableScreen';

// 화면 전환은 탭 상태로 (D-017). 테이블은 숨겨도 언마운트하지 않아 게임이 그대로 이어진다.
const TABS: { id: Tab; label: string }[] = [
  { id: 'table', label: '테이블' },
  { id: 'online', label: '온라인' },
  { id: 'coach', label: '코치' },
  { id: 'stats', label: '통계' },
  { id: 'replay', label: '리플레이' },
  { id: 'settings', label: '설정' },
];

export default function App() {
  const tab = useNav((s) => s.tab);
  const setTab = useNav((s) => s.setTab);
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">♠</span> Hold'em Lab
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        <div hidden={tab !== 'table'}>
          <TableScreen active={tab === 'table'} />
        </div>
        {tab === 'online' && <OnlineScreen active />}
        {tab === 'coach' && <CoachScreen />}
        {tab === 'settings' && <SettingsScreen />}
        {tab === 'stats' && <StatsScreen />}
        {tab === 'replay' && <ReplayScreen active />}
      </main>
    </div>
  );
}
